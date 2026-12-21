"""Rede TRIMODAL para a Safra: tabela (MLP + embeddings) + chuva (CNN 1D ou GRU na série alinhada ao plantio)
+ mapa de vegetação (CNN 2D). Fusão por concatenação -> MLP -> produtividade.

    python safra_nn.py --folds 1 --variante '{"chuva_arq": "gru", "lr": 0.001}'   # teste rápido (parte 0)
"""
import argparse, copy, json, os, time
import numpy as np
import pandas as pd
import torch
import torch.nn as nn
import torch.nn.functional as F
from sklearn.model_selection import KFold
from safra_base import carregar, partes, chuva_alinhada, NUM, CULT

torch.set_num_threads(os.cpu_count())
DEV = torch.device("cuda" if torch.cuda.is_available() else "cpu")


def preparar(df, stats=None):
    C, P = partes(df)
    sp = df.semana_plantio.to_numpy()
    A, M = chuva_alinhada(C, sp)
    tab = df[NUM].to_numpy(np.float32).copy()
    tab[:, 1] = np.log1p(tab[:, 1])  # área
    if stats is None:
        stats = dict(mu=tab.mean(0), sd=tab.std(0) + 1e-6, cmu=float(C.mean()), csd=float(C.std()))
    tab = (tab - stats["mu"]) / stats["sd"]
    cult = pd.Categorical(df.cultura, categories=CULT).codes.astype(np.int64)
    reg = (df.regiao.str[1:].astype(int) - 1).to_numpy(np.int64)
    irr = df.irrigado.to_numpy(np.float32)[:, None]
    chuva = np.stack([(A - stats["cmu"]) / stats["csd"] * M, M, (C - stats["cmu"]) / stats["csd"],
                      (A - stats["cmu"]) / stats["csd"] * M * (1 - irr)], 1).astype(np.float32)  # (n,4,40)
    img = ((P - 139.6) / 45.3)[:, None].astype(np.float32)  # (n,1,16,16)
    Pp = np.pad(P, ((0, 0), (1, 1), (1, 1)), mode="edge")
    gx = (Pp[:, 1:-1, 2:] - Pp[:, 1:-1, :-2]); gy = (Pp[:, 2:, 1:-1] - Pp[:, :-2, 1:-1])
    sob = (np.sqrt(gx ** 2 + gy ** 2) / 60.0 - 1)[:, None]
    claro = ((P < 80).astype(np.float32) * 2 - 1)[:, None]
    img = np.concatenate([img, sob.astype(np.float32), claro], 1)  # canais: mapa, gradiente, máscara de manchas
    ex = [A[:, a:b].sum(1) for a, b in [(0, 4), (4, 8), (8, 12), (12, 16), (16, 20), (0, 12)]]
    ex += [(A[:, :12] < 10).sum(1), P.mean((1, 2)), P.std((1, 2)), P.min((1, 2)), (P < 80).mean((1, 2)),
           np.abs(np.diff(P, axis=2)).mean((1, 2)) + np.abs(np.diff(P, axis=1)).mean((1, 2))]
    ex = np.stack(ex, 1).astype(np.float32)
    need = df.cultura.map({"milho": 425.0, "soja": 300.0, "trigo": 200.0}).to_numpy(np.float32)
    S = A[:, 1:11].sum(1)
    wf = np.where(df.irrigado.to_numpy() == 1, 1.0, np.minimum(S / need, 1.0))
    exc = np.maximum(S / need - 1, 0)
    agua = np.stack([wf, exc, S / need], 1).astype(np.float32)
    if "emu" not in stats:
        stats["emu"], stats["esd"] = ex.mean(0), ex.std(0) + 1e-6
    ex = (ex - stats["emu"]) / stats["esd"]
    return dict(tab=tab, cult=cult, reg=reg, chuva=chuva, img=img, extra=ex, agua=agua), stats


def _dil(x, k):
    p = k // 2; q = k - 1 - p
    return F.max_pool2d(F.pad(x, (p, q, p, q), mode="replicate"), k, 1)


def morf(x):
    """x padronizado (B,1,16,16) -> [x, top-hat escuro 7x7, top-hat aberto 2x2] (manchas compactas, sem linhas)."""
    u = x * (45.3 / 255) + 139.6 / 255
    clo = -_dil(-_dil(u, 7), 7)
    bth = clo - u
    bo = _dil(-_dil(-bth, 2), 2)
    return torch.cat([x, bth * 8 - 1, bo * 8 - 1], 1)


def morf_multi(x):
    u = x * (45.3 / 255) + 139.6 / 255
    cs = []
    for k in (5, 7, 9):
        clo = -_dil(-_dil(u, k), k)
        cs.append((clo - u) * 8 - 1)
    bth = -_dil(-_dil(u, 7), 7) - u
    bo = _dil(-_dil(-bth, 2), 2)
    return torch.cat([x] + cs + [bo * 8 - 1], 1)


class LinearBE(nn.Module):
    """BatchEnsemble (TabM): pesos compartilhados + vetores r, s por membro."""
    def __init__(self, i, o, k):
        super().__init__()
        self.lin = nn.Linear(i, o, bias=False)
        self.r = nn.Parameter(torch.ones(k, i) + 0.1 * torch.randn(k, i).sign() * (torch.rand(k, i) < 0.5))
        self.s = nn.Parameter(torch.ones(k, o))
        self.b = nn.Parameter(torch.zeros(k, o))

    def forward(self, x):  # x: (B,k,i)
        return self.lin(x * self.r) * self.s + self.b


class Res(nn.Module):
    def __init__(self, c):
        super().__init__()
        self.f = nn.Sequential(nn.Conv2d(c, c, 3, padding=1), nn.BatchNorm2d(c), nn.GELU(),
                               nn.Conv2d(c, c, 3, padding=1), nn.BatchNorm2d(c))

    def forward(self, x):
        return F.gelu(x + self.f(x))


class Trimodal(nn.Module):
    def __init__(self, v):
        super().__init__()
        self.v = v
        h = v.get("h", 64)
        self.e_cult = nn.Embedding(3, 8)
        self.e_reg = nn.Embedding(12, 8)
        n_ex = 12 if v.get("extra") else 0
        n_ex += 3 if v.get("agua") else 0
        self.tab = nn.Sequential(nn.Linear((80 if v.get("plr") else 5) + 16 + n_ex, 64), nn.GELU(), nn.Linear(64, 64), nn.GELU())
        if v.get("chuva_arq") == "gru":
            self.gru = nn.GRU(2 + (1 if v.get("chuva_irr") else 0) + 8, h, num_layers=v.get("gru_camadas", 1), dropout=v.get("gru_drop", 0.0), batch_first=True, bidirectional=True)
            self.gru_out = nn.Linear(4 * h, 64)
        if v.get("chuva_arq") == "tf":
            dm = v.get("tf_d", 64)
            self.tf_in = nn.Linear(2 + (1 if v.get("chuva_irr") else 0) + 8, dm)
            self.tf_pos = nn.Parameter(torch.randn(1, 41, dm) * 0.02)
            self.tf_cls = nn.Parameter(torch.zeros(1, 1, dm))
            camada = nn.TransformerEncoderLayer(dm, 4, 2 * dm, dropout=v.get("tf_drop", 0.1), batch_first=True, norm_first=True)
            self.tf = nn.TransformerEncoder(camada, v.get("tf_camadas", 2))
            self.tf_out = nn.Linear(2 * dm, 64)
        cin = 2 if v.get("chuva_so_alinhada", True) else 3
        cin += 1 if v.get("chuva_irr") else 0
        ci = 5 if v.get("morf_multi") else (3 if (v.get("img_canais") or v.get("img_morf")) else 1)
        if v.get("dano"):
            self.dmg = nn.Sequential(nn.Linear(64, 32), nn.GELU(), nn.Linear(32, 1))
            nn.init.zeros_(self.dmg[2].weight); nn.init.constant_(self.dmg[2].bias, -4.0)
            self.sens = nn.Embedding(3, 1)
            self.sens.weight.data[:, 0] = torch.tensor([0.6, 1.4, 0.8]).expm1().log()
        if v.get("reg_mult"):
            self.regm = nn.Embedding(36, 1); nn.init.zeros_(self.regm.weight)
        self.plr = None
        if v.get("plr"):
            self.freq = nn.Parameter(torch.randn(5, 16) * v.get("plr_sigma", 1.0))
            self.plr = nn.Sequential(nn.Linear(32, 16), nn.ReLU())
        n_tab = 5 * 16 if v.get("plr") else 5
        self.chuva = nn.Sequential(
            nn.Conv1d(cin + 8, h, 5, padding=2), nn.GELU(), nn.Conv1d(h, h, 5, padding=2), nn.GELU(),
            nn.Conv1d(h, h, 3, padding=1), nn.GELU())
        self.chuva_out = nn.Linear(h * 2 + h, 64)  # média + máximo + atenção
        self.att = nn.Conv1d(h, 1, 1)
        c = v.get("c", 32)

        def bloco(i, o):
            return nn.Sequential(nn.Conv2d(i, o, 3, padding=1), nn.BatchNorm2d(o), nn.GELU(),
                                 nn.Conv2d(o, o, 3, padding=1), nn.BatchNorm2d(o), nn.GELU())
        if v.get("img_arq") == "res":
            self.img = nn.Sequential(nn.Conv2d(ci, c, 3, padding=1), nn.BatchNorm2d(c), nn.GELU(),
                                     Res(c), Res(c), nn.Conv2d(c, 2 * c, 3, stride=2, padding=1), nn.BatchNorm2d(2 * c), nn.GELU(),
                                     Res(2 * c), Res(2 * c), nn.Dropout2d(v.get("drop2d", 0.1)),
                                     nn.Conv2d(2 * c, 4 * c, 3, stride=2, padding=1), nn.BatchNorm2d(4 * c), nn.GELU(), Res(4 * c))
        else:
            self.img = nn.Sequential(bloco(ci, c), nn.MaxPool2d(2), bloco(c, 2 * c), nn.MaxPool2d(2), bloco(2 * c, 4 * c))
        self.img_out = nn.Linear(4 * c * 2, 64)
        if v.get("film_chuva"):
            self.film_ch = nn.Linear(64, 2 * h)
        if v.get("film"):  # tabela+cultura modulam os mapas de características da imagem
            self.film = nn.Linear(64, 2 * 4 * c)
        d = 64 * 3 + 8
        k = v.get("be", 0)
        if k:
            self.final = nn.ModuleList([LinearBE(d, 128, k), LinearBE(128, 64, k), LinearBE(64, 1, k)])
            self.drop = nn.Dropout(v.get("drop", 0.1))
        else:
            self.final = nn.Sequential(nn.Linear(d, 128), nn.GELU(), nn.Dropout(v.get("drop", 0.1)),
                                       nn.Linear(128, 64), nn.GELU(), nn.Linear(64, 1))

    def forward(self, b):
        ec = self.e_cult(b["cult"])
        tn = b["tab"]
        if self.plr is not None:
            z = 2 * np.pi * tn[:, :, None] * self.freq[None]
            tn = self.plr(torch.cat([torch.sin(z), torch.cos(z)], 2)).flatten(1)
        ti = [tn, ec, self.e_reg(b["reg"])] + ([b["extra"]] if self.v.get("extra") else []) + ([b["agua"]] if self.v.get("agua") else [])
        zt = self.tab(torch.cat(ti, 1))
        ch = b["chuva"][:, :2] if self.v.get("chuva_so_alinhada", True) else b["chuva"][:, :3]
        if self.v.get("chuva_irr"):
            ch = torch.cat([ch, b["chuva"][:, 3:4]], 1)
        ch = torch.cat([ch, ec[:, :, None].expand(-1, -1, ch.shape[2])], 1)  # cultura em cada semana
        if self.v.get("chuva_arq") == "tf":
            x = self.tf_in(ch.transpose(1, 2))
            x = torch.cat([self.tf_cls.expand(len(x), -1, -1), x], 1) + self.tf_pos
            pad = torch.cat([torch.zeros_like(b["chuva"][:, 1, :1]), 1 - b["chuva"][:, 1]], 1).bool()
            hx = self.tf(x, src_key_padding_mask=pad)
            m = b["chuva"][:, 1:2].transpose(1, 2)
            zc = self.tf_out(torch.cat([hx[:, 0], (hx[:, 1:] * m).sum(1) / m.sum(1)], 1))
        elif self.v.get("chuva_arq") == "gru":
            hg, _ = self.gru(ch.transpose(1, 2))
            m = b["chuva"][:, 1:2].transpose(1, 2)
            zc = self.gru_out(torch.cat([(hg * m).sum(1) / m.sum(1), hg[:, 0]], 1))
        else:
            hch = self.chuva(ch)
            if self.v.get("film_chuva"):
                g, be_ = self.film_ch(zt).chunk(2, 1)
                hch = hch * (1 + g[:, :, None]) + be_[:, :, None]
            w = torch.softmax(self.att(hch).squeeze(1) + torch.log(b["chuva"][:, 1] + 1e-4), 1)
            zc = self.chuva_out(torch.cat([hch.mean(2), hch.amax(2), (hch * w[:, None]).sum(2)], 1))
        if self.v.get("morf_multi"):
            xi = morf_multi(b["img"][:, :1])
        elif self.v.get("img_morf"):
            xi = morf(b["img"][:, :1])
        else:
            xi = b["img"] if self.v.get("img_canais") else b["img"][:, :1]
        hi = self.img(xi)
        if self.v.get("film"):
            g, be = self.film(zt).chunk(2, 1)
            hi = hi * (1 + g[:, :, None, None]) + be[:, :, None, None]
        zi = self.img_out(torch.cat([hi.mean((2, 3)), hi.amax((2, 3))], 1))
        if self.v.get("sem_img"):
            zi = zi * 0
        if self.v.get("sem_chuva"):
            zc = zc * 0
        x = torch.cat([zt, zc, zi, ec], 1)
        if self.v.get("be"):
            x = x[:, None].expand(-1, self.v["be"], -1)
            x = self.drop(F.gelu(self.final[0](x)))
            x = F.gelu(self.final[1](x))
            out = self.final[2](x).squeeze(-1)   # (B, k): k membros
            return out.mean(1) if not self.training else out
        out = self.final(x).squeeze(1)
        if self.v.get("dano"):
            out = out * torch.exp(-F.softplus(self.sens(b["cult"])).squeeze(1) * F.softplus(self.dmg(zi)).squeeze(1))
        if self.v.get("reg_mult"):
            out = out * torch.exp(self.regm(b["reg"] * 3 + b["cult"]).squeeze(1))
        if self.v.get("piso_soft"):
            out = 0.1 + F.softplus(out - 0.1, beta=20)
        return out


def lote(D, idx):
    return {k: torch.as_tensor(v[idx]).to(DEV) for k, v in D.items()}


def treinar(Dtr, ytr, Dva, v, seed=0, log=None):
    seed = seed + v.get("seed0", 0)
    torch.manual_seed(seed); np.random.seed(seed)
    net = Trimodal(v).to(DEV)
    alvo = v.get("alvo", "mult")  # mult: saída = exp(rede), perda MSE no valor bruto (= RMSE da métrica)
    if alvo == "log":
        yt = np.log(ytr)
    else:
        yt = ytr
    ep, bs = v.get("ep", 40), v.get("bs", 128)
    opt = torch.optim.AdamW(net.parameters(), lr=v.get("lr", 2e-3), weight_decay=v.get("wd", 1e-4))
    passos = ep * int(np.ceil(len(ytr) / bs))
    sch = torch.optim.lr_scheduler.OneCycleLR(opt, v.get("lr", 2e-3), total_steps=passos, pct_start=0.2)
    yT = torch.as_tensor(yt, dtype=torch.float32, device=DEV)
    swa = torch.optim.swa_utils.AveragedModel(net) if v.get("swa") else None
    swa_ini = int(v.get("ep", 40) * (1 - v.get("swa", 0)))
    ema = torch.optim.swa_utils.AveragedModel(net, multi_avg_fn=torch.optim.swa_utils.get_ema_multi_avg_fn(v["ema"])) if v.get("ema") else None
    perda = (lambda p, t: F.huber_loss(p, t, delta=v.get("huber"))) if v.get("huber") else F.mse_loss
    base = float(np.log(ytr.mean()))
    for e in range(ep):
        net.train()
        perm = np.random.permutation(len(ytr))
        for s in range(0, len(perm), bs):
            ix = perm[s:s + bs]
            b = lote(Dtr, ix)
            if v.get("aug_dist"):  # distratores comprovados: plano/gradiente aleatório + linhas finas escuras
                im = b["img"][:, :1].clone()
                B_ = len(im)
                gx = torch.linspace(-1, 1, 16, device=DEV)
                a1 = torch.randn(B_, 1, 1, 1, device=DEV) * v["aug_dist"]; a2 = torch.randn(B_, 1, 1, 1, device=DEV) * v["aug_dist"]
                im = im + a1 * gx[None, None, None, :] + a2 * gx[None, None, :, None]
                sel = torch.rand(B_, device=DEV) < 0.3
                if sel.any():
                    r = torch.randint(0, 16, (B_,), device=DEV)
                    linha = torch.zeros_like(im); linha[torch.arange(B_), 0, r, :] = 1
                    linha = torch.where(torch.rand(B_, 1, 1, 1, device=DEV) < 0.5, linha, linha.transpose(2, 3))
                    im = torch.where(sel[:, None, None, None] & (linha > 0), im - 1.5, im)
                b["img"] = torch.cat([im, b["img"][:, 1:]], 1)
            if v.get("aug", True):  # espelhar/rotacionar o mapa: a produtividade não depende da orientação
                k = np.random.randint(4)
                b["img"] = torch.rot90(b["img"], k, (2, 3))
                if np.random.rand() < 0.5:
                    b["img"] = torch.flip(b["img"], (3,))
            o = net(b)
            if o.dim() == 2:   # BatchEnsemble: perda média dos membros
                yb = yT[ix][:, None].expand_as(o)
                if alvo == "mult":
                    loss = perda(torch.exp(o + base), yb)
                else:
                    loss = perda(o + (base if alvo == "log" else 0), yb)
                opt.zero_grad(); loss.backward(); opt.step(); sch.step()
                if ema is not None:
                    ema.update_parameters(net)
                continue
            if alvo == "mult":
                p = torch.exp(o + base)
                loss = perda(p, yT[ix])
            else:
                loss = perda(o + (base if alvo == "log" else 0), yT[ix])
            opt.zero_grad(); loss.backward(); opt.step(); sch.step()
            if ema is not None:
                ema.update_parameters(net)
        if swa is not None and e >= swa_ini:
            swa.update_parameters(net)
    if swa is not None:
        with torch.no_grad():
            swa.train()
            for s in range(0, min(len(ytr), 8192), 512):
                swa(lote(Dtr, np.arange(s, min(len(ytr), s + 512))))
        return swa.module
    if ema is not None:
        with torch.no_grad():   # BatchNorm: recalcula estatísticas com o modelo médio
            ema.train()
            for s in range(0, min(len(ytr), 8192), 512):
                ema(lote(Dtr, np.arange(s, min(len(ytr), s + 512))))
        return ema.module
    return net


@torch.no_grad()
def prever(net, D, v, ytr_mean, tta=True):
    net.eval()
    base = float(np.log(ytr_mean))
    alvo = v.get("alvo", "mult")
    outs = []
    n = len(D["tab"])
    for s in range(0, n, 2048):
        ix = np.arange(s, min(n, s + 2048))
        b = lote(D, ix)
        vs = []
        transf = [(k, f) for k in range(4) for f in (0, 1)] if tta else [(0, 0)]
        for k, f in transf:
            bb = dict(b); bb["img"] = torch.rot90(b["img"], k, (2, 3))
            if f:
                bb["img"] = torch.flip(bb["img"], (3,))
            o = net(bb)
            vs.append(torch.exp(o + base) if alvo == "mult" else (torch.exp(o + base) if alvo == "log" else o))
        outs.append(torch.stack(vs).mean(0).cpu().numpy())
    p = np.concatenate(outs)
    return np.maximum(p, 0.1) if v.get("piso", True) else p


def cv(v, folds=5, usar=None, seeds=1, verbose=True):
    tr, te = carregar()
    y = tr.produtividade.to_numpy(np.float32)
    oof = np.full(len(y), np.nan)
    pte = np.zeros(len(te))
    spl = list(KFold(5, shuffle=True, random_state=0).split(tr))
    for k, (a, b) in enumerate(spl[:folds]):
        t = time.time()
        Da, st = preparar(tr.iloc[a]); Db, _ = preparar(tr.iloc[b], st); Dt, _ = preparar(te, st)
        pv = 0; pt = 0
        for s in range(seeds):
            net = treinar(Da, y[a], Db, v, seed=s)
            pv = pv + prever(net, Db, v, y[a].mean()) / seeds
            if folds == 5:
                pt = pt + prever(net, Dt, v, y[a].mean()) / seeds
        oof[b] = pv
        pte += pt / 5 if folds == 5 else 0
        if verbose:
            print(f"  fold {k} rmse={np.sqrt(np.mean((pv - y[b]) ** 2)):.4f} ({time.time() - t:.0f}s)", flush=True)
    m = ~np.isnan(oof)
    return float(np.sqrt(np.mean((oof[m] - y[m]) ** 2))), oof, pte


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--variante", default="{}")
    ap.add_argument("--folds", type=int, default=1)
    ap.add_argument("--seeds", type=int, default=1)
    ap.add_argument("--nome", default="x")
    a = ap.parse_args()
    v = json.loads(a.variante)
    t = time.time()
    r, oof, pte = cv(v, a.folds, seeds=a.seeds)
    print(f">>> {a.nome} {v}: RMSE={r:.4f} ({time.time() - t:.0f}s)", flush=True)
    os.makedirs("res", exist_ok=True)
    np.save(f"res/oof_{a.nome}.npy", oof)
    if a.folds == 5:
        np.save(f"res/te_{a.nome}.npy", pte)
    with open("res/log.txt", "a") as f:
        f.write(f"{a.nome}\t{a.folds}\t{a.seeds}\t{r:.4f}\t{json.dumps(v)}\n")
