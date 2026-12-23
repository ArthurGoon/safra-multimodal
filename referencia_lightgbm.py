"""Referência com LightGBM: resumos da chuva alinhada ao plantio e medidas morfológicas do mapa.

    python referencia_lightgbm.py            # com morfologia (0,481 t/ha)
    python referencia_lightgbm.py --simples  # sem morfologia (0,548 t/ha)
"""

import argparse
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
from scipy import ndimage as ndi
from sklearn.model_selection import KFold

from dados import CULTURAS, NUMERICAS, alinhar_ao_plantio, carregar, separar

RESULTADOS = Path(__file__).resolve().parent / "resultados"
AGUA_NECESSARIA_MM = {"milho": 425, "soja": 300, "trigo": 200}
JANELAS = [(0, 4), (4, 8), (8, 12), (12, 16), (16, 20), (0, 12), (0, 20)]


def variaveis_simples(df):
    chuva, mapa = separar(df)
    alinhada, _ = alinhar_ao_plantio(chuva, df.semana_plantio)
    pixels = mapa.reshape(len(mapa), -1)
    X = df[NUMERICAS].reset_index(drop=True)
    X["cultura"] = pd.Categorical(df.cultura, categories=CULTURAS).codes
    X["regiao"] = df.regiao.str[1:].astype(int).to_numpy()
    novas = {f"chuva_{a}_{b}": alinhada[:, a:b].sum(1) for a, b in JANELAS}
    novas |= {f"chuva_semana_{k}": alinhada[:, k] for k in range(20)}
    novas |= {
        "chuva_total": chuva.sum(1),
        "semanas_secas": (alinhada[:, :12] < 10).sum(1),
        "chuva_maxima": alinhada[:, :12].max(1),
        "mapa_media": pixels.mean(1), "mapa_desvio": pixels.std(1), "mapa_minimo": pixels.min(1),
        "mapa_gradiente": np.abs(np.diff(mapa, axis=2)).mean((1, 2)) + np.abs(np.diff(mapa, axis=1)).mean((1, 2)),
        "mapa_centro": mapa[:, 4:12, 4:12].mean((1, 2)),
    }
    novas |= {f"mapa_abaixo_{t}": (pixels < t).mean(1) for t in (60, 80, 100, 120)}
    novas |= {f"mapa_q{q}": np.percentile(pixels, q, axis=1) for q in (5, 10, 25, 50, 75, 90)}
    return pd.concat([X, pd.DataFrame(novas)], axis=1)


def variaveis_morfologicas(mapa):
    """Separa regiões escuras compactas (manchas) de linhas finas, em três tamanhos de janela."""
    def media(m):
        return m.reshape(len(m), -1).mean(1)

    X = {}
    for k in (5, 7, 9):
        escuro = ndi.grey_closing(mapa, size=(1, k, k)) - mapa
        claro = mapa - ndi.grey_opening(mapa, size=(1, k, k))
        X[f"escuro_{k}"], X[f"claro_{k}"] = media(escuro), media(claro)
        for a in (2, 3):
            manchas = ndi.grey_opening(escuro, size=(1, a, a))
            X[f"manchas_{k}_{a}"] = media(manchas)
            X[f"manchas_{k}_{a}_acima_30"] = media(manchas > 30)
            X[f"manchas_{k}_{a}_acima_50"] = media(manchas > 50)
            X[f"linhas_{k}_{a}"] = media(escuro - manchas)
            X[f"claro_{k}_{a}"] = media(ndi.grey_opening(claro, size=(1, a, a)))
    vizinhos = mapa[:, :-2, 1:-1] + mapa[:, 2:, 1:-1] + mapa[:, 1:-1, :-2] + mapa[:, 1:-1, 2:]
    X["laplaciano"] = media(np.abs(4 * mapa[:, 1:-1, 1:-1] - vizinhos))
    manchas = ndi.grey_opening(ndi.grey_closing(mapa, size=(1, 7, 7)) - mapa, size=(1, 2, 2))
    X["numero_de_manchas"] = [ndi.label(m > 40)[1] for m in manchas]
    return pd.DataFrame(X)


def variaveis_de_agua(df):
    """Água recebida entre a 3ª e a 12ª semana depois do plantio, comparada ao que a cultura precisa."""
    chuva, _ = separar(df)
    alinhada, _ = alinhar_ao_plantio(chuva, df.semana_plantio)
    recebida = alinhada[:, 2:12].sum(1)
    necessaria = df.cultura.map(AGUA_NECESSARIA_MM).to_numpy()
    sem_irrigacao = 1 - df.irrigado.to_numpy()
    return pd.DataFrame({
        "agua_recebida": recebida,
        "agua_suficiente": np.where(sem_irrigacao == 1, np.minimum(recebida, necessaria) / necessaria, 1.0),
        "agua_em_excesso": sem_irrigacao * np.maximum(recebida - necessaria, 0) / necessaria,
    })


def variaveis(df, simples=False):
    X = variaveis_simples(df)
    if simples:
        return X
    return pd.concat([X, variaveis_morfologicas(separar(df)[1]), variaveis_de_agua(df)], axis=1)


PADRAO = {"n_estimators": 2000, "learning_rate": 0.03, "num_leaves": 31, "colsample_bytree": 0.5}


def modelo(semente=0, **ajuste):
    return lgb.LGBMRegressor(**{**PADRAO, **ajuste}, subsample=0.8, subsample_freq=1, random_state=semente, verbose=-1)


def validar(X, y, divisoes, X_teste=None, sementes=1, **ajuste):
    """Validação cruzada. Devolve a previsão de cada talhão feita por modelos que não o viram e a do teste."""
    fora, no_teste = np.zeros(len(y)), np.zeros(0 if X_teste is None else len(X_teste))
    for a, b in divisoes:
        for semente in range(sementes):
            m = modelo(semente, **ajuste).fit(X.iloc[a], y[a])
            fora[b] += m.predict(X.iloc[b]) / sementes
            if X_teste is not None:
                no_teste += m.predict(X_teste) / sementes / len(divisoes)
    return np.maximum(fora, 0.1), np.maximum(no_teste, 0.1)


def main(simples):
    treino, teste = carregar()
    y = treino.produtividade.to_numpy()
    divisoes = list(KFold(5, shuffle=True, random_state=0).split(treino))
    fora, no_teste = validar(variaveis(treino, simples), y, divisoes, variaveis(teste, simples))
    print(f"RMSE: {np.sqrt(np.mean((fora - y) ** 2)):.4f} t/ha")
    RESULTADOS.mkdir(exist_ok=True)
    np.savez(RESULTADOS / ("lightgbm_simples.npz" if simples else "lightgbm.npz"), fora=fora, teste=no_teste)


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--simples", action="store_true", help="só variáveis simples, sem morfologia")
    main(ap.parse_args().simples)
