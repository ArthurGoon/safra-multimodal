"""Combina a rede e o LightGBM com pesos não negativos e mostra o erro por cultura.

Usa os arquivos gravados por rede.py e referencia_lightgbm.py em resultados/.
"""

from pathlib import Path

import numpy as np
from scipy.optimize import nnls

from dados import CULTURAS, carregar
from rede import rmse

RESULTADOS = Path(__file__).resolve().parent / "resultados"

treino, _ = carregar()
y = treino.produtividade.to_numpy()
modelos = {p.stem: np.load(p) for p in sorted(RESULTADOS.glob("*.npz"))}
fora = np.column_stack([m["fora"] for m in modelos.values()])
pesos, _ = nnls(fora, y)
pesos /= pesos.sum()
combinado = fora @ pesos

for nome, previsto, peso in zip(modelos, fora.T, pesos):
    print(f"{nome:<12} RMSE {rmse(y, previsto):.4f}  peso {peso:.2f}")
print(f"{'combinação':<12} RMSE {rmse(y, combinado):.4f}")
for cultura in CULTURAS:
    dela = (treino.cultura == cultura).to_numpy()
    print(f"  {cultura:<10} RMSE {rmse(y[dela], combinado[dela]):.4f}")
