"""O painel usa a mesma rede do PyTorch, reage como se espera e o README repete os números calculados."""

import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

RAIZ = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RAIZ))
R = json.loads((RAIZ / "docs" / "resultados.json").read_text(encoding="utf-8"))
LEIAME = (RAIZ / "README.md").read_text(encoding="utf-8")
PAGINA = (RAIZ / "docs" / "index.html").read_text(encoding="utf-8")
precisa_node = pytest.mark.skipif(shutil.which("node") is None, reason="precisa do Node")


def node(*args):
    feito = subprocess.run(["node", *map(str, args)], cwd=RAIZ / "testes", capture_output=True, text=True, check=True)
    return json.loads(feito.stdout)


@precisa_node
def test_navegador_repete_o_pytorch():
    diferencas = node("conferir_modelo.mjs", RAIZ / "docs", "conferencia.json")
    assert len(diferencas) == 12 and max(diferencas) < 0.005  # t/ha


@precisa_node
def test_extremos_fazem_sentido():
    for t in node("situacoes.mjs"):
        assert 0.1 <= t["tudo_ruim"] < t["tipico"] < t["tudo_bom"]
        assert t["sem_chuva"] < 0.8 * t["tipico"]
        assert t["irrigado"] - t["irrigado_sem_chuva"] < 0.5 * (t["tipico"] - t["sem_chuva"])  # a irrigação protege
        assert t["seis_manchas"] < t["tipico"] < t["mapa_limpo"]
        assert abs(t["so_linhas"] - t["mapa_limpo"]) < 0.5 * (t["mapa_limpo"] - t["seis_manchas"])
        assert t["solo_ruim"] < t["tipico"] < t["solo_otimo"]
        assert all(p == sorted(set(p), reverse=True) for p in t["passadas"])  # cada falha nova derruba
        assert abs(t["sobra"]) < 1e-9  # as três partes somam a diferença


@precisa_node
def test_a_hora_da_seca_importa():
    r = node("estacao.mjs")
    base, secas, inicio = r["normal"]["semSeca"], r["normal"]["secas"], r["plantio"] - 1
    pior = min(range(len(secas)), key=secas.__getitem__)
    assert inicio <= pior <= inicio + 10  # logo depois do plantio
    assert base - secas[pior] > 1.5 and max(abs(base - v) for v in secas[:3] + secas[inicio + 16:]) < 0.1
    assert r["irrigado"]["pior"]["esta"] < 0.5 * r["normal"]["pior"]["esta"]  # a irrigação protege
    # frase da página: os mesmos 60 mm a menos custam até 1,0 t/ha na pior semana e nada da 26ª em diante
    assert f"{base - min(r['iguais']):.1f}" == "1.0" and max(abs(base - v) for v in r["iguais"][25:]) < 0.05
    assert "custa até <b>1,0 t/ha</b> na pior semana e nada da 26ª em diante" in PAGINA


def test_numeros_fixos_da_pagina():
    m = {x["id"]: x["rmse"] for x in R["modelos"]}
    reducao = R["comparacoes"]["rede_x_lightgbm"]["reducao"]
    assert f">{virgula(m['rede_completa'], 2)}</span> t/ha" in PAGINA and f">{100 * reducao:.0f}%</b> menos" in PAGINA
    assert "http" not in "".join(re.findall(r'(?:src|href)="([^"]+)"', PAGINA)).replace("https://github.com/ArthurGoon", "")


def virgula(v, casas):
    return f"{v:.{casas}f}".replace(".", ",")


def test_numeros_do_readme():
    m = {x["id"]: x for x in R["modelos"]}
    c, ref = R["comparacoes"], m[R["referencia"]]
    gru = [virgula(-v, 3) for v in c["gru_x_cnn"]["ic"][::-1]]
    esperado = [
        f"erra {virgula(m['rede_completa']['rmse'], 2)} t/ha", f"erra {virgula(ref['rmse'], 2)}.",
        f"É {100 * c['rede_x_lightgbm']['reducao']:.0f}% menos", f"cultura erra {virgula(m['media']['rmse'], 2)}",
        f"explica {100 * R['r2_so_cultura']:.0f}% da variação",
        f"a rede explica {100 * m['rede_completa']['explicado_dentro_da_cultura']:.0f}%",
        f"LightGBM, {100 * ref['explicado_dentro_da_cultura']:.0f}%",
        f"em média {virgula(R['manchas']['soja'][0], 1)} t/ha", f"cinco ou mais, {virgula(R['manchas']['soja'][5], 1)}",
        f"de {virgula(m['rede_chuva_cnn']['rmse'], 2)} para {virgula(m['rede_completa']['rmse'], 2)}",
        f"de {gru[0]} a {gru[1]}",
        f"({virgula(m['rede_mapa_simples']['rmse'], 3)} para {virgula(m['rede_completa']['rmse'], 3)})",
        f"({virgula(m['rede_completa']['rmse'], 3)} e {virgula(R['outras_sementes'], 3)})",
        f"de {virgula(m['lightgbm_simples']['rmse'], 2)} para {virgula(m['lightgbm']['rmse'], 2)}",
        f"LightGBM dá {virgula(R['combinacao'], 3)}", f"continua em {virgula(R['escolha_sem_olhar'], 3)}",
        f"de {virgula(m['lightgbm']['rmse'], 2)} para {virgula(R['regiao_nova'], 2)} t/ha",
        "vai de {:.0f}% a {:.0f}%".format(*(100 * v for v in c["rede_x_lightgbm"]["ic_reducao"]))]
    assert all(v["manchas"] < 0 <= v["linhas"] for v in R["falhas_no_mapa"].values())  # linhas não reduzem a produção
    esperado += [f"| {x['nome']} | {virgula(x['rmse'], 3)} |" for x in R["modelos"]]
    for nome, d in R["culturas"].items():
        esperado.append(f"| {nome.capitalize()} | {virgula(d['media'], 1)} | {virgula(d['rmse']['rede_completa'], 2)} | "
                        f"{virgula(d['rmse'][R['referencia']], 2)} | {100 * d['explicado']['rede_completa']:.0f}% |")
    assert not [e for e in esperado if e not in LEIAME]


def test_nada_da_base_foi_publicado():
    """O painel só leva pesos, médias e contagens: nenhum arquivo de docs tem lista com um valor por talhão."""
    def maior_lista(v):
        filhos = v.values() if isinstance(v, dict) else v if isinstance(v, list) else []
        return max([len(v) if isinstance(v, list) else 0, *map(maior_lista, filhos)])
    assert maior_lista(R) <= 40
    assert not list((RAIZ / "docs").glob("*.csv"))
