"""Rede com três entradas (tabela, chuva e mapa) que estima a produtividade em t/ha.

    python rede.py --partes 1        # 1 das 5 partes da validação (cerca de 40 min em CPU)
    python rede.py --sementes 3      # validação completa, média de 3 redes por parte (GPU recomendada)
"""

import argparse
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from sklearn.model_selection import KFold
from torch import nn

from dados import LADO, PIXEL_DESVIO, PIXEL_MEDIA, carregar, preparar

VARIANTES = {
    "completa": "GRU na chuva, canais que destacam manchas e linhas falsas no treino",
    "chuva_cnn": "convoluções no lugar da GRU",
    "mapa_simples": "só o mapa original, sem os canais de manchas e sem linhas falsas",
}
APARELHO = torch.device("cuda" if torch.cuda.is_available() else "cpu")
RESULTADOS = Path(__file__).resolve().parent / "resultados"
PRODUTIVIDADE_MINIMA = 0.1  # menor valor observado no treino


# ---------- mapa: separar manchas de linhas ----------

def dilatar(x, k):
    antes, depois = k // 2, k - 1 - k // 2
    return F.max_pool2d(F.pad(x, (antes, depois, antes, depois), mode="replicate"), k, 1)


def erodir(x, k):
    return -dilatar(-x, k)


def canais_morfologicos(mapa):
    """Mapa original, regiões escuras (top-hat 7x7) e só as regiões compactas (abertura 2x2).

    A abertura apaga linhas de um pixel de largura e preserva manchas, que são o que reduz a produção.
    """
    brilho = (mapa * PIXEL_DESVIO + PIXEL_MEDIA) / 255
    escuro = erodir(dilatar(brilho, 7), 7) - brilho
    compacto = dilatar(erodir(escuro, 2), 2)
    return torch.cat([mapa, escuro * 8 - 1, compacto * 8 - 1], 1)


# ---------- arquitetura ----------

def bloco_cnn(entrada, saida):
    return nn.Sequential(
        nn.Conv2d(entrada, saida, 3, padding=1), nn.BatchNorm2d(saida), nn.GELU(),
        nn.Conv2d(saida, saida, 3, padding=1), nn.BatchNorm2d(saida), nn.GELU())


class ChuvaCNN(nn.Module):
    """Alternativa à GRU, usada só na comparação: convoluções de uma dimensão ao longo das semanas."""
    def __init__(self, entrada, oculto):
        super().__init__()
        self.conv = nn.Sequential(
            nn.Conv1d(entrada, oculto, 5, padding=2), nn.GELU(), nn.Conv1d(oculto, oculto, 5, padding=2), nn.GELU(),
            nn.Conv1d(oculto, oculto, 3, padding=1), nn.GELU())
        self.atencao = nn.Conv1d(oculto, 1, 1)
        self.saida = nn.Linear(3 * oculto, 64)

    def forward(self, serie, mascara):
        h = self.conv(serie.transpose(1, 2))
        peso = torch.softmax(self.atencao(h).squeeze(1) + torch.log(mascara[:, :, 0] + 1e-4), 1)
        return self.saida(torch.cat([h.mean(2), h.amax(2), (h * peso[:, None]).sum(2)], 1))


class RedeSafra(nn.Module):
    def __init__(self, variante="completa", oculto=64, canais=32, dropout=0.1):
        super().__init__()
        self.variante = variante
        self.cultura = nn.Embedding(3, 8)
        self.regiao = nn.Embedding(12, 8)
        self.tabela = nn.Sequential(nn.Linear(5 + 16, 64), nn.GELU(), nn.Linear(64, 64), nn.GELU())
        if variante == "chuva_cnn":
            self.chuva_cnn = ChuvaCNN(2 + 8, oculto)
        else:
            self.gru = nn.GRU(2 + 8, oculto, num_layers=2, dropout=0.1, batch_first=True, bidirectional=True)
            self.chuva = nn.Linear(4 * oculto, 64)
        self.cnn = nn.Sequential(
            bloco_cnn(1 if variante == "mapa_simples" else 3, canais), nn.MaxPool2d(2),
            bloco_cnn(canais, 2 * canais), nn.MaxPool2d(2),
            bloco_cnn(2 * canais, 4 * canais))
        self.mapa = nn.Linear(8 * canais, 64)
        self.final = nn.Sequential(
            nn.Linear(3 * 64 + 8, 128), nn.GELU(), nn.Dropout(dropout),
            nn.Linear(128, 64), nn.GELU(), nn.Linear(64, 1))

    def forward(self, x):
        cultura = self.cultura(x["cultura"])
        z_tabela = self.tabela(torch.cat([x["tabela"], cultura, self.regiao(x["regiao"])], 1))

        # a cultura entra em cada semana, porque a necessidade de água muda entre milho, soja e trigo
        semanas = x["chuva"].shape[2]
        serie = torch.cat([x["chuva"], cultura[:, :, None].expand(-1, -1, semanas)], 1).transpose(1, 2)
        mascara = x["chuva"][:, 1:2].transpose(1, 2)
        if self.variante == "chuva_cnn":
            z_chuva = self.chuva_cnn(serie, mascara)
        else:
            h, _ = self.gru(serie)
            z_chuva = self.chuva(torch.cat([(h * mascara).sum(1) / mascara.sum(1), h[:, 0]], 1))

        m = self.cnn(x["mapa"] if self.variante == "mapa_simples" else canais_morfologicos(x["mapa"]))
        z_mapa = self.mapa(torch.cat([m.mean((2, 3)), m.amax((2, 3))], 1))

        return self.final(torch.cat([z_tabela, z_chuva, z_mapa, cultura], 1)).squeeze(1)


# ---------- aumento de dados ----------

def girar(mapa, voltas, espelhar):
    mapa = torch.rot90(mapa, voltas, (2, 3))
    return torch.flip(mapa, (3,)) if espelhar else mapa


def distrair(mapa, forca=0.5):
    """Soma um gradiente de brilho e, em 30% dos mapas, uma linha escura falsa. Nenhum dos dois afeta a produção."""
    n = len(mapa)
    rampa = torch.linspace(-1, 1, LADO, device=mapa.device)
    a, b = torch.randn(2, n, 1, 1, 1, device=mapa.device) * forca
    mapa = mapa + a * rampa[None, None, None, :] + b * rampa[None, None, :, None]
    linha = torch.zeros_like(mapa)
    linha[torch.arange(n), 0, torch.randint(0, LADO, (n,), device=mapa.device)] = 1
    deitada = torch.rand(n, 1, 1, 1, device=mapa.device) < 0.5
    linha = torch.where(deitada, linha, linha.transpose(2, 3))
    sorteada = torch.rand(n, 1, 1, 1, device=mapa.device) < 0.3
    return torch.where(sorteada & (linha > 0), mapa - 1.5, mapa)


# ---------- treino, previsão e validação cruzada ----------

def lote(entradas, indices):
    return {nome: torch.as_tensor(v[indices]).to(APARELHO) for nome, v in entradas.items()}


def treinar(entradas, y, semente=0, epocas=40, tamanho_lote=128, taxa=1e-3, variante="completa"):
    torch.manual_seed(semente)
    sorteio = np.random.default_rng(semente)
    rede = RedeSafra(variante).to(APARELHO)
    otimizador = torch.optim.AdamW(rede.parameters(), lr=taxa, weight_decay=1e-4)
    passos = epocas * int(np.ceil(len(y) / tamanho_lote))
    agenda = torch.optim.lr_scheduler.OneCycleLR(otimizador, taxa, total_steps=passos, pct_start=0.2)
    alvo = torch.as_tensor(y, dtype=torch.float32, device=APARELHO)
    rede.train()
    for _ in range(epocas):
        ordem = sorteio.permutation(len(y))
        for inicio in range(0, len(y), tamanho_lote):
            indices = ordem[inicio:inicio + tamanho_lote]
            x = lote(entradas, indices)
            if variante != "mapa_simples":
                x["mapa"] = distrair(x["mapa"])
            x["mapa"] = girar(x["mapa"], sorteio.integers(4), sorteio.random() < 0.5)
            perda = F.mse_loss(rede(x), alvo[indices])
            otimizador.zero_grad()
            perda.backward()
            otimizador.step()
            agenda.step()
    return rede


@torch.no_grad()
def prever(rede, entradas):
    """Média das previsões nas 8 orientações do mapa (4 giros, com e sem espelho)."""
    rede.eval()
    saidas = []
    for inicio in range(0, len(entradas["tabela"]), 2048):
        x = lote(entradas, slice(inicio, inicio + 2048))
        orientacoes = [rede({**x, "mapa": girar(x["mapa"], v, e)}) for v in range(4) for e in (False, True)]
        saidas.append(torch.stack(orientacoes).mean(0).cpu().numpy())
    return np.maximum(np.concatenate(saidas), PRODUTIVIDADE_MINIMA)


def rmse(y, previsto):
    return float(np.sqrt(np.mean((np.asarray(y) - previsto) ** 2)))


def validar(partes=(1, 2, 3, 4, 5), sementes=1, epocas=40, variante="completa", primeira=0, nome=None):
    """Validação cruzada: cada talhão é previsto por redes que não o viram no treino.

    Cada parte é gravada assim que termina (previsões em .npz e pesos em .pt), para o treino poder ser retomado.
    """
    RESULTADOS.mkdir(exist_ok=True)
    nome = nome or variante
    treino, teste = carregar()
    y = treino.produtividade.to_numpy(np.float32)
    divisoes = list(KFold(5, shuffle=True, random_state=0).split(treino))
    for parte in partes:
        a, b = divisoes[parte - 1]
        inicio = time.time()
        entradas, escala = preparar(treino.iloc[a])
        validacao, _ = preparar(treino.iloc[b], escala)
        entradas_teste, _ = preparar(teste, escala)
        redes = [treinar(entradas, y[a], semente, epocas, variante=variante)
                 for semente in range(primeira, primeira + sementes)]
        fora = np.mean([prever(r, validacao) for r in redes], 0)
        no_teste = np.mean([prever(r, entradas_teste) for r in redes], 0)
        np.savez(RESULTADOS / f"{nome}_parte{parte}.npz", indices=b, fora=fora, teste=no_teste)
        torch.save({"pesos": [r.state_dict() for r in redes], "escala": escala}, RESULTADOS / f"{nome}_parte{parte}.pt")
        print(f"parte {parte}: RMSE {rmse(y[b], fora):.4f} ({time.time() - inicio:.0f} s)", flush=True)


def juntar_partes(nome="completa"):
    """Junta as cinco partes em um arquivo só e mostra o erro final. Não faz nada se faltar alguma."""
    arquivos = [RESULTADOS / f"{nome}_parte{parte}.npz" for parte in range(1, 6)]
    if not all(arquivo.exists() for arquivo in arquivos):
        return
    y = carregar()[0].produtividade.to_numpy(np.float32)
    fora, no_teste = np.zeros(len(y)), 0
    for arquivo in arquivos:
        parte = np.load(arquivo)
        fora[parte["indices"]] = parte["fora"]
        no_teste = no_teste + parte["teste"] / 5
    np.savez(RESULTADOS / f"rede_{nome}.npz", fora=fora, teste=no_teste)
    print(f"validação cruzada completa: RMSE {rmse(y, fora):.4f} t/ha")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--partes", type=int, nargs="+", default=[1, 2, 3, 4, 5], help="quais partes da validação rodar")
    ap.add_argument("--sementes", type=int, default=1, help="redes treinadas por parte")
    ap.add_argument("--epocas", type=int, default=40)
    ap.add_argument("--variante", choices=VARIANTES, default="completa",
                    help="; ".join(f"{k}: {v}" for k, v in VARIANTES.items()))
    ap.add_argument("--primeira-semente", type=int, default=0)
    ap.add_argument("--nome", help="nome dos arquivos em resultados/ (padrão: o da variante)")
    args = ap.parse_args()
    validar(args.partes, args.sementes, args.epocas, args.variante, args.primeira_semente, args.nome)
    juntar_partes(args.nome or args.variante)
