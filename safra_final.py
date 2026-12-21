# Envio final (NÃO envia nada): FINAIS = {nome: variante}; SEEDS_FINAL = n; %run -i safra_final.py
# Treina cada variante em 5 folds x SEEDS_FINAL (ou reaproveita res/oof_F_*.npy), faz blend NNLS no OOF
# (inclui o LightGBM morfológico se res_local/*.npy existir) e grava submissao.csv.
import os, json, time
import numpy as np, pandas as pd
from scipy.optimize import nnls
import importlib, safra_nn
importlib.reload(safra_nn)
from safra_nn import cv
from safra_base import carregar

tr, te = carregar()
y = tr.produtividade.to_numpy(float)
FINAIS = globals().get("FINAIS", {"gru": {"alvo": "raw", "lr": 1e-3, "chuva_arq": "gru"}})
SEEDS_FINAL = globals().get("SEEDS_FINAL", 3)
os.makedirs("res", exist_ok=True)
rmse = lambda p: float(np.sqrt(np.mean((p - y) ** 2)))

OOF, TE = {}, {}
for nome, v in FINAIS.items():
    fo, ft = f"res/oof_F_{nome}.npy", f"res/te_F_{nome}.npy"
    if os.path.exists(fo) and os.path.exists(ft):
        OOF[nome], TE[nome] = np.load(fo), np.load(ft)
    else:
        t = time.time()
        r, oof, pte = cv(v, 5, seeds=SEEDS_FINAL, verbose=False)
        np.save(fo, oof); np.save(ft, pte)
        OOF[nome], TE[nome] = oof, pte
        print(f"treinado {nome}: {time.time() - t:.0f}s", flush=True)
    print(f">>> FINAL {nome}: OOF RMSE={rmse(OOF[nome]):.4f}", flush=True)
for nome in ("lgbm_morf",):
    for pasta in ("res_local/", ""):
        if os.path.exists(f"{pasta}oof_{nome}.npy"):
            OOF[nome], TE[nome] = np.load(f"{pasta}oof_{nome}.npy"), np.load(f"{pasta}te_{nome}.npy")
            break
    if nome in OOF:
        print(f">>> {nome}: OOF RMSE={rmse(OOF[nome]):.4f}")

nomes = list(OOF)
Pm = np.column_stack([OOF[k] for k in nomes])
w, _ = nnls(Pm, y)
w = w / w.sum()
blend_oof = np.maximum(Pm @ w, 0.1)
blend_te = np.maximum(np.column_stack([TE[k] for k in nomes]) @ w, 0.1)
print(">>> pesos:", {k: round(float(x), 3) for k, x in zip(nomes, w)}, "| BLEND OOF RMSE =", round(rmse(blend_oof), 4))
for c in ("milho", "soja", "trigo"):
    m = (tr.cultura == c).to_numpy()
    print(f"    {c}: {np.sqrt(np.mean((blend_oof[m] - y[m]) ** 2)):.4f}")

sub = pd.DataFrame({"id": te["id"], "produtividade": blend_te})
assert len(sub) == 6000 and np.isfinite(sub.produtividade).all()
sub.to_csv("submissao.csv", index=False)
print("submissao.csv gravado (NÃO enviado):", sub.shape, sub.produtividade.describe().round(3).to_dict())
