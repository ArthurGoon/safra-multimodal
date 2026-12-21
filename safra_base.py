"""Dados e features da Olimpíada Safra (compartilhado pelos experimentos)."""
import os
import numpy as np
import pandas as pd

AQUI = os.path.dirname(os.path.abspath(__file__))
PASTA = os.path.join(AQUI, "dados", "safra")
NUM = ["solo", "area_ha", "fertilizante_kg_ha", "semana_plantio", "irrigado"]
CULT = ["milho", "soja", "trigo"]


def carregar():
    tr = pd.read_csv(os.path.join(PASTA, "treino.csv"))
    te = pd.read_csv(os.path.join(PASTA, "teste.csv"))
    return tr, te


def partes(df):
    C = df.filter(regex="^chuva_").to_numpy(np.float32)
    P = df.filter(regex="^pixel_").to_numpy(np.float32).reshape(-1, 16, 16)
    return C, P


def chuva_alinhada(C, sp, L=40):
    """Série de chuva a partir da semana de plantio (índice 0 = semana do plantio). Fora da temporada = 0,
    com máscara."""
    A = np.zeros((len(C), L), np.float32)
    M = np.zeros((len(C), L), np.float32)
    for i in range(len(C)):
        s = int(sp[i]) - 1
        k = min(L, 40 - s)
        A[i, :k] = C[i, s:s + k]
        M[i, :k] = 1
    return A, M


def features_gbm(df):
    C, P = partes(df)
    sp = df.semana_plantio.to_numpy()
    A, M = chuva_alinhada(C, sp)
    X = df[NUM].copy()
    X["cultura"] = pd.Categorical(df.cultura, categories=CULT).codes
    X["regiao"] = df.regiao.str[1:].astype(int)
    for a, b in [(0, 4), (4, 8), (8, 12), (12, 16), (16, 20), (0, 12), (0, 20)]:
        X[f"ch_{a}_{b}"] = A[:, a:b].sum(1)
    for k in range(20):
        X[f"cha_{k}"] = A[:, k]
    X["ch_total"] = C.sum(1)
    X["ch_seca_0_12"] = (A[:, :12] < 10).sum(1)
    X["ch_max_0_12"] = A[:, :12].max(1)
    X["px_mean"] = P.mean((1, 2)); X["px_std"] = P.std((1, 2)); X["px_min"] = P.min((1, 2))
    for t in (60, 80, 100, 120):
        X[f"px_lt{t}"] = (P < t).mean((1, 2))
    for q in (5, 10, 25, 50, 75, 90):
        X[f"px_q{q}"] = np.percentile(P.reshape(len(P), -1), q, axis=1)
    X["px_grad"] = np.abs(np.diff(P, axis=2)).mean((1, 2)) + np.abs(np.diff(P, axis=1)).mean((1, 2))
    X["px_centro"] = P[:, 4:12, 4:12].mean((1, 2))
    return X
