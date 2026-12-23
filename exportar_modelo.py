"""Exporta para o painel a rede treinada na parte 1 da validação (docs/modelo.bin e docs/modelo.json).

    python rede.py --partes 1
    python exportar_modelo.py

Só saem os pesos da rede e estatísticas gerais. Nenhum talhão da base é gravado.
Também cria testes/conferencia.json, com talhões fictícios previstos pelo PyTorch, para testar a versão do navegador.
"""

import copy
import json
from pathlib import Path

import numpy as np
import torch
from torch.nn.utils.fusion import fuse_conv_bn_eval

from dados import CULTURAS, LADO, PIXEL_DESVIO, PIXEL_MEDIA, SEMANAS, preparar
from rede import RESULTADOS, RedeSafra, prever

RAIZ = Path(__file__).resolve().parent
DOCS = RAIZ / "docs"


def juntar_normalizacao(rede):
    """Embute cada BatchNorm na convolução anterior. A previsão não muda e o navegador faz menos contas."""
    rede = copy.deepcopy(rede).eval()
    for bloco in (0, 2, 4):
        for k in (0, 3):
            rede.cnn[bloco][k] = fuse_conv_bn_eval(rede.cnn[bloco][k], rede.cnn[bloco][k + 1])
            rede.cnn[bloco][k + 1] = torch.nn.Identity()
    return rede


def gravar(rede, escala, pasta):
    tensores, partes, inicio = [], [], 0
    for nome, valor in juntar_normalizacao(rede).state_dict().items():
        v = valor.cpu().numpy().astype("<f2")
        tensores.append({"nome": nome, "forma": list(v.shape), "inicio": inicio})
        partes.append(v.ravel())
        inicio += v.size
    media, desvio = escala["tabela"]
    chuva_media, chuva_desvio = escala["chuva"]
    descricao = {
        "escala": {"tabela_media": np.float64(media).tolist(), "tabela_desvio": np.float64(desvio).tolist(),
                   "chuva_media": chuva_media, "chuva_desvio": chuva_desvio,
                   "pixel_media": PIXEL_MEDIA, "pixel_desvio": PIXEL_DESVIO},
        "tensores": tensores}
    (pasta / "modelo.bin").write_bytes(np.concatenate(partes).tobytes())
    (pasta / "modelo.json").write_text(json.dumps(descricao))


def conferencia(rede, escala, n=12):
    """Talhões sorteados sem relação com a base, com a previsão do PyTorch."""
    import pandas as pd
    r = np.random.default_rng(0)
    tabela = pd.DataFrame({
        "cultura": [CULTURAS[i % 3] for i in range(n)], "regiao": [f"R{i + 1:02d}" for i in range(n)],
        "solo": r.random(n).round(2), "area_ha": r.integers(5, 400, n), "fertilizante_kg_ha": r.integers(0, 321, n),
        "semana_plantio": r.integers(1, 21, n), "irrigado": r.integers(0, 2, n)})
    chuva = r.gamma(1, 30, (n, SEMANAS)).round(1)
    mapa = np.clip(r.normal(140, 45, (n, LADO**2)).round(), 0, 255)
    df = pd.concat([tabela, pd.DataFrame(chuva).add_prefix("chuva_"), pd.DataFrame(mapa).add_prefix("pixel_")], axis=1)
    previsto = prever(rede, preparar(df, escala)[0])
    return [{"cultura": i % 3, "regiao": i, "solo": float(t.solo), "area": int(t.area_ha),
             "adubo": int(t.fertilizante_kg_ha), "semana": int(t.semana_plantio), "irrigado": int(t.irrigado),
             "chuva": chuva[i].tolist(), "mapa": mapa[i].astype(int).tolist(), "previsto": round(float(previsto[i]), 5)}
            for i, t in enumerate(tabela.itertuples())]


if __name__ == "__main__":
    salvo = torch.load(RESULTADOS / "completa_parte1.pt", map_location="cpu", weights_only=False)
    rede = RedeSafra()
    rede.load_state_dict(salvo["pesos"][0])
    gravar(rede, salvo["escala"], DOCS)
    (RAIZ / "testes" / "conferencia.json").write_text(json.dumps(conferencia(rede, salvo["escala"])))
