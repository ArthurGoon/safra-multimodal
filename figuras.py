"""Figuras do README. Usa só docs/resultados.json (médias) e um mapa fictício, então roda sem a base."""

import json
from pathlib import Path

import matplotlib
import numpy as np
import torch

from dados import LADO, PIXEL_DESVIO, PIXEL_MEDIA
from rede import canais_morfologicos

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

RAIZ = Path(__file__).resolve().parent
FIGURAS = RAIZ / "figuras"
LARANJA, VERDE, CINZA, TINTA, LEVE, LINHA = "#d9622b", "#0f8f84", "#c9ccc5", "#1f2421", "#5d645f", "#dfe1db"
plt.rcParams.update({
    "font.size": 13, "text.color": TINTA, "axes.labelcolor": LEVE, "xtick.color": LEVE, "ytick.color": LEVE,
    "axes.edgecolor": LINHA, "axes.spines.top": False, "axes.spines.right": False, "axes.titlelocation": "left",
    "axes.titlesize": 14, "figure.dpi": 150, "savefig.bbox": "tight", "savefig.facecolor": "white"})


def virgula(v, casas=2):
    return f"{v:.{casas}f}".replace(".", ",")


def chuva(r):
    fig, eixos = plt.subplots(1, 2, figsize=(11, 3.8), sharey=True)
    series = r["chuva_por_semana"]
    eixos[0].bar(range(1, 41), series["calendario"], color=CINZA, width=0.75)
    eixos[0].set(title="Pela semana do calendário", xlabel="semana da temporada", ylabel="correlação", yticks=(0, 0.1, 0.2))
    eixos[1].bar(range(21), series["plantio"], width=0.75, color=[VERDE if 2 <= k <= 11 else CINZA for k in range(21)])
    eixos[1].set(title="Pelas semanas depois do plantio", xlabel="semanas depois do plantio", xticks=range(0, 21, 2))
    for e in eixos:
        e.grid(axis="y", color=LINHA)
        e.set_axisbelow(True)
        e.tick_params(length=0)
        e.yaxis.set_major_formatter(lambda v, _: virgula(v, 1))
    fig.tight_layout()
    fig.savefig(FIGURAS / "chuva.png")


def mapa_ficticio(semente=3):
    """Mapa desenhado por fórmula: relevo suave, ruído, duas manchas e uma linha fina."""
    r = np.random.default_rng(semente)
    i, j = np.mgrid[:LADO, :LADO]
    mapa = 165 + 16 * np.sin(i / 5) + 12 * np.cos(j / 6) + r.normal(0, 7, (LADO, LADO))
    for a, b in ((4, 4), (11, 5)):
        mapa -= 105 * np.exp(-((i - a) ** 2 + (j - b) ** 2) / (2 * 1.4**2))
    mapa[np.arange(1, 14), 13 - np.arange(1, 14) // 4] -= 80
    return np.clip(mapa, 0, 255)


def mapa():
    m = mapa_ficticio()
    entrada = torch.as_tensor((m - PIXEL_MEDIA) / PIXEL_DESVIO, dtype=torch.float32)[None, None]
    _, escuro, compacto = canais_morfologicos(entrada)[0].numpy()
    fig, eixos = plt.subplots(1, 3, figsize=(11, 4.1))
    titulos = ["Mapa de vegetação\n(verde escuro: mais densa)", "Tudo o que é mais ralo\nque o entorno",
               "Só o que é compacto:\nas manchas ficam, a linha some"]
    cores_dos_mapas = ("Greens", "Oranges", "Oranges")
    for e, imagem, titulo, cores in zip(eixos, (m, escuro, compacto), titulos, cores_dos_mapas, strict=True):
        limites = {"vmin": 0, "vmax": 255} if cores == "Greens" else {"vmin": -1, "vmax": float(escuro.max())}
        e.imshow(imagem, cmap=cores, **limites)
        e.set_title(titulo, fontsize=13)
        e.set(xticks=[], yticks=[])
        e.spines[:].set_visible(False)
    fig.tight_layout()
    fig.savefig(FIGURAS / "mapa.png")


def manchas(r):
    fig, eixos = plt.subplots(1, 3, figsize=(11, 3.4))
    for e, (cultura, medias) in zip(eixos, r["manchas"].items(), strict=True):
        barras = e.bar(range(6), medias, color=VERDE, width=0.7)
        e.bar_label(barras, [virgula(v, 1) for v in medias], color=TINTA, padding=2)
        e.set_title(f"{cultura.capitalize()} (t/ha)", pad=22)
        e.set(xticks=range(6), xticklabels=[*"01234", "5+"], yticks=[], xlabel="manchas no mapa")
        e.spines["left"].set_visible(False)
        e.tick_params(length=0)
    fig.tight_layout()
    fig.savefig(FIGURAS / "manchas.png")


if __name__ == "__main__":
    FIGURAS.mkdir(exist_ok=True)
    resultados = json.loads((RAIZ / "docs" / "resultados.json").read_text(encoding="utf-8"))
    chuva(resultados)
    mapa()
    manchas(resultados)
