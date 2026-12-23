"""Leitura e preparo dos três tipos de dado: tabela, chuva semanal e mapa de vegetação."""

from pathlib import Path

import numpy as np
import pandas as pd

PASTA = Path(__file__).resolve().parent / "dados" / "safra"
NUMERICAS = ["solo", "area_ha", "fertilizante_kg_ha", "semana_plantio", "irrigado"]
CULTURAS = ["milho", "soja", "trigo"]
SEMANAS = 40
LADO = 16  # o mapa tem 16 x 16 pixels
PIXEL_MEDIA, PIXEL_DESVIO = 139.6, 45.3


def carregar():
    return pd.read_csv(PASTA / "treino.csv"), pd.read_csv(PASTA / "teste.csv")


def separar(df):
    """Devolve a chuva (n, 40) e o mapa (n, 16, 16)."""
    chuva = df.filter(regex="^chuva_").to_numpy(np.float32)
    mapa = df.filter(regex="^pixel_").to_numpy(np.float32).reshape(-1, LADO, LADO)
    return chuva, mapa


def alinhar_ao_plantio(chuva, semana_plantio):
    """Desloca cada série para começar na semana do plantio.

    Devolve a série alinhada e uma máscara: 1 onde há dado, 0 depois do fim do calendário.
    """
    alinhada, mascara = np.zeros_like(chuva), np.zeros_like(chuva)
    for i, semana in enumerate(np.asarray(semana_plantio, dtype=int)):
        n = SEMANAS - (semana - 1)
        alinhada[i, :n] = chuva[i, semana - 1:]
        mascara[i, :n] = 1
    return alinhada, mascara


def preparar(df, escala=None):
    """Entradas da rede. A escala é calculada no treino e reaproveitada na validação e no teste."""
    chuva, mapa = separar(df)
    alinhada, mascara = alinhar_ao_plantio(chuva, df.semana_plantio)
    tabela = df[NUMERICAS].to_numpy(np.float32).copy()
    tabela[:, 1] = np.log1p(tabela[:, 1])  # área tem cauda longa
    if escala is None:
        escala = {
            "tabela": (tabela.mean(0), tabela.std(0) + 1e-6),
            "chuva": (float(chuva.mean()), float(chuva.std())),
        }
    media, desvio = escala["tabela"]
    chuva_media, chuva_desvio = escala["chuva"]
    entradas = {
        "tabela": (tabela - media) / desvio,
        "cultura": pd.Categorical(df.cultura, categories=CULTURAS).codes.astype(np.int64),
        "regiao": (df.regiao.str[1:].astype(int) - 1).to_numpy(np.int64),
        "chuva": np.stack([(alinhada - chuva_media) / chuva_desvio * mascara, mascara], 1).astype(np.float32),
        "mapa": ((mapa - PIXEL_MEDIA) / PIXEL_DESVIO)[:, None].astype(np.float32),
    }
    return entradas, escala
