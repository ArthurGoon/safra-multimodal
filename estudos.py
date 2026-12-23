"""Estudos com LightGBM que sustentam as afirmações do README. Leva cerca de 40 minutos em 2 núcleos.

    python estudos.py            # roda todos e grava resultados/estudos.json e as previsões em .npz
    python estudos.py fontes     # roda só um: ajuste, fontes, calendario ou regiao
"""

import json
import sys

import numpy as np
import pandas as pd
from sklearn.model_selection import GroupKFold, KFold, train_test_split

from dados import carregar, separar
from referencia_lightgbm import RESULTADOS, modelo, validar, variaveis

ARQUIVO = RESULTADOS / "estudos.json"


def rmse(y, previsto):
    return float(np.sqrt(np.mean((y - previsto) ** 2)))


def colunas(X):
    """Separa as variáveis pela fonte de onde vieram."""
    chuva = [c for c in X if c.startswith(("chuva_", "agua_", "semanas_secas"))]
    mapa = [c for c in X if c.startswith(("mapa_", "escuro_", "claro_", "manchas_", "linhas_", "laplaciano", "numero_de"))]
    return [c for c in X if c not in chuva + mapa], chuva, mapa


def ajuste(X, y, divisoes, _):
    """Dá ao LightGBM a melhor chance: 16 combinações sorteadas e média de 3 modelos.

    A escolha usa só o treino da primeira parte, dividido em dois. A validação da rede não participa.
    """
    r = np.random.default_rng(0)
    a, b = train_test_split(divisoes[0][0], test_size=0.25, random_state=0)
    melhor = (np.inf, {})
    for _ in range(16):
        opcao = {"learning_rate": 0.02, "n_estimators": 6000, "num_leaves": int(r.choice([7, 15, 31, 63])),
                 "colsample_bytree": float(r.choice([0.3, 0.5, 0.8])), "min_child_samples": int(r.choice([10, 20, 50])),
                 "reg_lambda": float(r.choice([0, 1, 10]))}
        m = modelo(**opcao)
        m.fit(X.iloc[a], y[a], eval_X=X.iloc[b], eval_y=y[b], callbacks=[parar_cedo()])
        erro = rmse(y[b], m.predict(X.iloc[b]))
        if erro < melhor[0]:
            # a amostra final é um terço maior, então as árvores crescem na mesma proporção
            melhor = (erro, {**opcao, "n_estimators": int(m.best_iteration_ * 4 / 3)})
    fora, _ = validar(X, y, divisoes, sementes=3, **melhor[1])
    np.savez(RESULTADOS / "lightgbm_ajustado.npz", fora=fora)
    return {"rmse": rmse(y, fora), "opcoes": melhor[1]}


def parar_cedo():
    import lightgbm as lgb
    return lgb.early_stopping(150, verbose=False)


def fontes(X, y, divisoes, _):
    """Quanto o erro cai com cada fonte de dado."""
    tabela, chuva, mapa = colunas(X)
    usadas = {"tabela": tabela, "tabela + chuva": tabela + chuva, "tabela + mapa": tabela + mapa}
    saida = {}
    for nome, lista in usadas.items():
        fora, _ = validar(X[lista], y, divisoes)
        saida[nome] = rmse(y, fora)
        np.savez(RESULTADOS / f"lightgbm_{nome.replace(' + ', '_')}.npz", fora=fora)
    return saida


def calendario(X, y, divisoes, treino):
    """A mesma chuva contada pela semana do calendário, sem alinhar ao plantio."""
    tabela, _, mapa = colunas(X)
    chuva = separar(treino)[0]
    bruta = pd.DataFrame(chuva, columns=[f"semana_{k + 1}" for k in range(chuva.shape[1])])
    for a in range(0, 40, 4):
        bruta[f"soma_{a + 1}_{a + 4}"] = chuva[:, a:a + 4].sum(1)
    fora, _ = validar(pd.concat([X[tabela + mapa], bruta], axis=1), y, divisoes)
    np.savez(RESULTADOS / "lightgbm_calendario.npz", fora=fora)
    return {"rmse": rmse(y, fora)}


def regiao(X, y, _, treino):
    """Prevê regiões inteiras que ficaram fora do treino."""
    fora, _ = validar(X.drop(columns="regiao"), y, list(GroupKFold(6).split(X, groups=treino.regiao)))
    np.savez(RESULTADOS / "lightgbm_regiao_nova.npz", fora=fora)
    return {"rmse": rmse(y, fora)}


if __name__ == "__main__":
    RESULTADOS.mkdir(exist_ok=True)
    treino, _ = carregar()
    y = treino.produtividade.to_numpy()
    X = variaveis(treino)
    divisoes = list(KFold(5, shuffle=True, random_state=0).split(treino))
    todos = {f.__name__: f for f in (fontes, calendario, regiao, ajuste)}
    for nome in sys.argv[1:] or todos:
        saida = json.loads(ARQUIVO.read_text()) if ARQUIVO.exists() else {}
        saida[nome] = todos[nome](X, y, divisoes, treino)
        ARQUIVO.write_text(json.dumps(saida, indent=1, ensure_ascii=False))
        print(nome, saida[nome], flush=True)
