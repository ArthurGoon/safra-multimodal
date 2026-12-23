"""Testes sem os dados do projeto: usam talhões inventados com o mesmo formato."""

import sys
from pathlib import Path

import numpy as np
import pandas as pd
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import rede
from dados import CULTURAS, LADO, SEMANAS, alinhar_ao_plantio, preparar
from rede import RedeSafra, canais_morfologicos, girar, lote, prever, treinar


def talhoes(n=24, semente=0):
    r = np.random.default_rng(semente)
    df = pd.DataFrame({
        "cultura": r.choice(CULTURAS, n), "regiao": [f"R{i}" for i in r.integers(1, 13, n)],
        "solo": r.random(n), "area_ha": r.uniform(1, 500, n), "fertilizante_kg_ha": r.uniform(0, 300, n),
        "semana_plantio": r.integers(1, 20, n), "irrigado": r.integers(0, 2, n)})
    chuva = pd.DataFrame(r.gamma(2, 10, (n, SEMANAS)), columns=[f"chuva_{i:02d}" for i in range(SEMANAS)])
    mapa = pd.DataFrame(r.uniform(40, 220, (n, LADO**2)), columns=[f"pixel_{i:03d}" for i in range(LADO**2)])
    return pd.concat([df, chuva, mapa], axis=1)


def test_chuva_comeca_na_semana_do_plantio():
    chuva = np.arange(SEMANAS, dtype=np.float32)[None]
    alinhada, mascara = alinhar_ao_plantio(chuva, [5])
    assert alinhada[0, 0] == 4  # a 5ª semana do calendário vira a primeira
    assert mascara[0].sum() == SEMANAS - 4
    assert (alinhada[0, SEMANAS - 4:] == 0).all()


def test_canal_compacto_guarda_mancha_e_apaga_linha():
    mapa = torch.zeros(2, 1, LADO, LADO)
    mapa[0, 0, 6:9, 6:9] = -3  # mancha de 3 x 3
    mapa[1, 0, 8, :] = -3      # linha de um pixel
    escuro, compacto = canais_morfologicos(mapa)[:, 1], canais_morfologicos(mapa)[:, 2]
    fundo = -1.0
    assert escuro[0].max() > fundo + 1 and escuro[1].max() > fundo + 1
    assert compacto[0].max() > fundo + 1
    assert torch.allclose(compacto[1], torch.full_like(compacto[1], fundo), atol=1e-5)


def test_validacao_usa_a_escala_do_treino():
    treino, novo = talhoes(24, 0), talhoes(24, 1)
    _, escala = preparar(treino)
    com_escala, _ = preparar(novo, escala)
    sozinho, _ = preparar(novo)
    assert not np.allclose(com_escala["tabela"], sozinho["tabela"])


def test_previsao_nao_depende_da_orientacao_do_mapa():
    entradas, _ = preparar(talhoes())
    modelo = RedeSafra()
    girado = {**entradas, "mapa": girar(torch.as_tensor(entradas["mapa"]), 1, True).numpy()}
    np.testing.assert_allclose(prever(modelo, entradas), prever(modelo, girado), atol=1e-4)


def test_treino_curto_reduz_o_erro():
    df = talhoes(128)
    entradas, _ = preparar(df)
    y = (3 + 2 * (df.cultura == "milho")).to_numpy(np.float32)
    antes = np.mean((prever(RedeSafra(), entradas) - y) ** 2)
    depois = np.mean((prever(treinar(entradas, y, epocas=15, tamanho_lote=32), entradas) - y) ** 2)
    assert depois < antes / 2


def test_lote_leva_todas_as_entradas():
    entradas, _ = preparar(talhoes())
    x = lote(entradas, np.arange(4))
    assert RedeSafra()(x).shape == (4,)


def test_validacao_grava_e_junta_as_partes(tmp_path, monkeypatch):
    df = talhoes(60)
    df["produtividade"] = 3 + 2 * (df.cultura == "milho")
    monkeypatch.setattr(rede, "carregar", lambda: (df, talhoes(10, 1)))
    monkeypatch.setattr(rede, "RESULTADOS", tmp_path)
    for variante in rede.VARIANTES:
        rede.validar(epocas=1, variante=variante)
        rede.juntar_partes(variante)
        salvo = np.load(tmp_path / f"rede_{variante}.npz")
        assert salvo["fora"].shape == (60,) and (salvo["fora"] > 0).all() and salvo["teste"].shape == (10,)
