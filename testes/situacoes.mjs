// Prevê talhões extremos com o modelo do painel. test_painel.py confere se o resultado faz sentido.
import { readFileSync } from "node:fs";
import { Calculadora, contribuicoes } from "../docs/calculo.js";
import { Rede } from "../docs/rede.js";
import { chuvaTipica, ENTRE_MANCHAS, tipico } from "../docs/talhao.js";

const docs = new URL("../docs/", import.meta.url), bruto = readFileSync(new URL("modelo.bin", docs));
const calculo = new Calculadora(new Rede(JSON.parse(readFileSync(new URL("modelo.json", docs))),
  bruto.buffer.slice(bruto.byteOffset, bruto.byteOffset + bruto.length)));
const seis = [[3, 3], [4, 10], [8, 6], [11, 12], [12, 3], [8, 13]];
const linhas = [[1, 2, 13, 6], [3, 14, 14, 9], [14, 1, 6, 12]];
const regioes = process.argv[2] === "todas" ? [...Array(12).keys()] : [0, 6];

const saida = [];
for (let cultura = 0; cultura < 3; cultura++) for (const regiao of regioes) {
  const t = tipico(cultura, regiao), vezes = (k) => chuvaTipica(regiao).map((v) => v * k);
  const casos = {
    tipico: {}, sem_chuva: { chuva: vezes(0) }, chuva_dobrada: { chuva: vezes(2) }, chuva_tripla: { chuva: vezes(3) },
    irrigado: { irrigado: true }, irrigado_sem_chuva: { irrigado: true, chuva: vezes(0) },
    mapa_limpo: { manchas: [] }, seis_manchas: { manchas: seis }, so_linhas: { manchas: [], linhas },
    sem_adubo: { adubo: 0 }, adubo_maximo: { adubo: 320 }, solo_ruim: { solo: 0.05 }, solo_otimo: { solo: 0.95 },
    plantio_cedo: { semana: 1 }, plantio_tarde: { semana: 20 },
    tudo_ruim: { solo: 0.05, chuva: vezes(0), manchas: seis, adubo: cultura === 1 ? 320 : 0 },
    tudo_bom: { solo: 0.95, irrigado: true, manchas: [], adubo: cultura === 1 ? 60 : 200 },
  };
  const previsto = Object.fromEntries(Object.entries(casos).map(([k, v]) => [k, calculo.prever({ ...t, ...v })]));
  // o pincel atravessa o talhão em três direções, abrindo falhas na distância mínima
  const passadas = [[0, 1], [1, 0], [0.7, 0.7]].map(([di, dj]) => [0, 1, 2, 3].map((n) =>
    calculo.prever({ ...t, manchas: Array.from({ length: n }, (_, k) => [di ? 3 + k * ENTRE_MANCHAS * di : 8, dj ? 3 + k * ENTRE_MANCHAS * dj : 8]) })));
  const { atual, referencia, partes } = contribuicoes(calculo, { ...t, ...casos.tudo_ruim }, t);
  saida.push({ cultura, regiao, ...previsto, passadas, sobra: atual - referencia - partes.lavoura - partes.chuva - partes.mapa });
}
console.log(JSON.stringify(saida));
