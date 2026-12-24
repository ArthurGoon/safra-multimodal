"""Compara os modelos e grava em docs/resultados.json todos os números do README, das figuras e do painel.

Usa as previsões da validação cruzada que rede.py, referencia_lightgbm.py e estudos.py deixam em resultados/.
Só saem médias e contagens. Nenhum talhão da base é gravado.
"""

import json

import numpy as np
import pandas as pd
from scipy import ndimage as ndi
from scipy.optimize import nnls
from sklearn.model_selection import KFold

from dados import CULTURAS, alinhar_ao_plantio, carregar, separar
from estudos import ARQUIVO as ESTUDOS
from exportar_modelo import DOCS
from rede import rmse
from referencia_lightgbm import RESULTADOS

MODELOS = {
    "media": "Média da cultura",
    "lightgbm_simples": "LightGBM, sem as medidas das manchas",
    "lightgbm": "LightGBM, com as medidas das manchas",
    "lightgbm_ajustado": "LightGBM ajustado, média de 3 modelos",
    "rede_chuva_cnn": "Rede, com convoluções na chuva",
    "rede_mapa_simples": "Rede, sem os filtros do mapa",
    "rede_completa": "Rede completa, com GRU na chuva",
}


def intervalo(valores):
    return [round(float(v), 4) for v in np.quantile(valores, [0.025, 0.975])]


def comparar(y, a, b, regioes, repeticoes=2000):
    """RMSE de a menos RMSE de b nos mesmos talhões, com intervalo de 95% por reamostragem."""
    ea, eb = (a - y) ** 2, (b - y) ** 2
    r = np.random.default_rng(0)
    grupos = [np.flatnonzero(regioes == g) for g in np.unique(regioes)]

    def conta(i):
        ra, rb = np.sqrt(ea[i].mean()), np.sqrt(eb[i].mean())
        return ra - rb, 1 - ra / rb
    talhoes = np.array([conta(r.integers(0, len(y), len(y))) for _ in range(repeticoes)])
    blocos = np.array([conta(np.concatenate([grupos[k] for k in r.integers(0, len(grupos), len(grupos))]))
                       for _ in range(repeticoes)])
    diferenca, reducao = conta(np.arange(len(y)))
    return {"diferenca": round(float(diferenca), 4), "ic": intervalo(talhoes[:, 0]),
            "ic_por_regiao": intervalo(blocos[:, 0]), "reducao": round(float(reducao), 4),
            "ic_reducao": intervalo(talhoes[:, 1])}


def media_da_cultura(treino, y, divisoes):
    fora = np.zeros(len(y))
    for a, b in divisoes:
        medias = pd.Series(y[a]).groupby(treino.cultura.to_numpy()[a]).mean()
        fora[b] = treino.cultura.iloc[b].map(medias)
    return fora


def combinar(y, previsoes, divisoes):
    """Combinação com pesos não negativos. Os pesos de cada parte vêm das outras quatro."""
    P = np.column_stack(previsoes)
    fora = np.zeros(len(y))
    for a, b in divisoes:
        pesos, _ = nnls(P[a], y[a])
        fora[b] = P[b] @ (pesos / pesos.sum())
    return fora


def escolher_sem_olhar(y, previsoes, divisoes):
    """Escolhe a versão da rede em quatro partes e mede o erro na quinta."""
    fora = np.zeros(len(y))
    for a, b in divisoes:
        fora[b] = min(previsoes, key=lambda p: rmse(y[a], p[a]))[b]
    return fora


def chuva_por_semana(treino, y):
    """Correlação da chuva de cada semana com a produtividade, sem irrigação e descontada a média da cultura."""
    seco = (treino.irrigado == 0).to_numpy()
    alvo = pd.Series(y[seco])
    alvo = (alvo - alvo.groupby(treino.cultura.to_numpy()[seco]).transform("mean")).to_numpy()
    chuva = separar(treino)[0]
    alinhada, _ = alinhar_ao_plantio(chuva, treino.semana_plantio)
    return {"calendario": [round(float(np.corrcoef(chuva[seco, k], alvo)[0, 1]), 3) for k in range(40)],
            "plantio": [round(float(np.corrcoef(alinhada[seco, k], alvo)[0, 1]), 3) for k in range(21)]}


def chuva_comum(treino):
    """Faixa em que ficam 98% dos talhões: milímetros somados de 2 a 11 semanas depois do plantio."""
    alinhada, _ = alinhar_ao_plantio(separar(treino)[0], treino.semana_plantio)
    return [int(round(v, -1)) for v in np.quantile(alinhada[:, 2:12].sum(1), [0.01, 0.99])]


def separar_falhas(mapa):
    """O que é mais ralo que o entorno, dividido em manchas (compactas) e linhas (estreitas)."""
    escuro = ndi.grey_closing(mapa, size=(1, 7, 7)) - mapa
    compacto = ndi.grey_opening(escuro, size=(1, 2, 2))
    return compacto, escuro - compacto


def contar_manchas(mapa):
    return np.array([ndi.label(m > 40)[1] for m in separar_falhas(mapa)[0]])


def efeito_das_falhas(treino, y):
    """Mudança em t/ha ligada a um desvio padrão a mais de manchas ou de linhas, com o resto igual."""
    mapa = separar(treino)[1]
    falhas = np.column_stack([f.mean((1, 2)) for f in separar_falhas(mapa)])
    saida = {}
    for c in CULTURAS:
        dela = (treino.cultura == c).to_numpy()
        t, f = treino[dela], falhas[dela]
        outros = np.column_stack([pd.get_dummies(t.regiao), t.solo, t.fertilizante_kg_ha, t.fertilizante_kg_ha**2,
                                  mapa[dela].mean((1, 2))]).astype(float)
        coefs = np.linalg.lstsq(np.column_stack([(f - f.mean(0)) / f.std(0), outros]), y[dela], rcond=None)[0]
        saida[c] = {"manchas": round(float(coefs[0]), 3), "linhas": round(float(coefs[1]), 3)}
    return saida


def main():
    treino, _ = carregar()
    y = treino.produtividade.to_numpy()
    cultura = treino.cultura.to_numpy()
    divisoes = list(KFold(5, shuffle=True, random_state=0).split(treino))
    fora = {nome: np.load(RESULTADOS / f"{nome}.npz")["fora"] for nome in MODELOS if nome != "media"}
    fora["media"] = media_da_cultura(treino, y, divisoes)
    outras = np.load(RESULTADOS / "rede_completa_outras_sementes.npz")["fora"]
    referencia = min(("lightgbm", "lightgbm_ajustado"), key=lambda m: rmse(y, fora[m]))
    estudos = json.loads(ESTUDOS.read_text())

    def explicado(nome, quais=slice(None)):
        return round(1 - rmse(y[quais], fora[nome][quais]) ** 2 / rmse(y[quais], fora["media"][quais]) ** 2, 5)

    saida = {
        "talhoes": len(y),
        "modelos": [{"id": m, "nome": nome, "rmse": round(rmse(y, fora[m]), 4),
                     "explicado_dentro_da_cultura": explicado(m)} for m, nome in MODELOS.items()],
        "r2_total": round(1 - rmse(y, fora["rede_completa"]) ** 2 / y.var(), 4),
        "r2_so_cultura": round(1 - rmse(y, fora["media"]) ** 2 / y.var(), 4),
        "referencia": referencia,
        "comparacoes": {
            "rede_x_lightgbm": comparar(y, fora["rede_completa"], fora[referencia], treino.regiao),
            "gru_x_cnn": comparar(y, fora["rede_completa"], fora["rede_chuva_cnn"], treino.regiao),
            "manchas_na_rede": comparar(y, fora["rede_completa"], fora["rede_mapa_simples"], treino.regiao),
            "manchas_na_rede_outras_sementes": comparar(y, outras, fora["rede_mapa_simples"], treino.regiao)},
        "outras_sementes": round(rmse(y, outras), 4),
        "escolha_sem_olhar": round(rmse(y, escolher_sem_olhar(y, [
            fora["rede_completa"], outras, fora["rede_mapa_simples"], fora["rede_chuva_cnn"]], divisoes)), 4),
        "combinacao": round(rmse(y, combinar(y, [fora["rede_completa"], outras, fora["rede_mapa_simples"],
                                                 fora["rede_chuva_cnn"], fora["lightgbm"]], divisoes)), 4),
        "fontes": {**{k: round(v, 4) for k, v in estudos["fontes"].items()}, "as três": round(rmse(y, fora["lightgbm"]), 4)},
        "calendario": round(estudos["calendario"]["rmse"], 4),
        "regiao_nova": round(estudos["regiao"]["rmse"], 4),
        "ajuste": estudos["ajuste"]["opcoes"],
        "chuva_por_semana": chuva_por_semana(treino, y),
        "chuva_comum": chuva_comum(treino),
        "falhas_no_mapa": efeito_das_falhas(treino, y),
        "culturas": {}, "manchas": {}}

    manchas = np.minimum(contar_manchas(separar(treino)[1]), 5)
    parte = np.load(RESULTADOS / "completa_parte1.npz")
    painel = np.zeros(len(y), bool)
    painel[parte["indices"]] = True
    fora["painel"] = np.where(painel, 0, np.nan)
    fora["painel"][parte["indices"]] = parte["fora"]
    saida["modelo_do_painel"] = {"rmse": round(rmse(y[painel], fora["painel"][painel]), 4), "talhoes": int(painel.sum())}
    for c in CULTURAS:
        dela = cultura == c
        faixa = pd.qcut(fora["rede_completa"][dela], 10, labels=False)
        dec = pd.DataFrame({"f": faixa, "p": fora["rede_completa"][dela], "y": y[dela]}).groupby("f")
        saida["culturas"][c] = {
            "talhoes": int(dela.sum()), "media": round(float(y[dela].mean()), 3),
            "rmse": {m: round(rmse(y[dela], fora[m][dela]), 4) for m in MODELOS},
            "explicado": {m: explicado(m, dela) for m in ("rede_completa", referencia)},
            "erro_mediano_pct": round(float(np.median(np.abs(fora["rede_completa"][dela] / y[dela] - 1))), 4),
            "erro_90_painel": round(float(np.quantile(np.abs(fora["painel"] - y)[dela & painel], 0.9)), 3),
            "decis": [[round(float(p), 3), round(float(v), 3)] for p, v in zip(dec.p.mean(), dec.y.mean(), strict=True)]}
        saida["manchas"][c] = [round(float(y[dela & (manchas == k)].mean()), 3) for k in range(6)]
    saida["manchas_talhoes"] = np.bincount(manchas).tolist()
    (DOCS / "resultados.json").write_text(json.dumps(saida, indent=1, ensure_ascii=False) + "\n")
    print(json.dumps(saida, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    main()
