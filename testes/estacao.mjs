// Colheita prevista com a seca em cada semana, do jeito que a página calcula. test_painel.py confere o resultado.
import { readFileSync } from "node:fs";
import { Pensador } from "../docs/pensar.js";
import { SECA, tipico } from "../docs/talhao.js";

const docs = new URL("../docs/", import.meta.url), bruto = readFileSync(new URL("modelo.bin", docs));
const pesos = bruto.buffer.slice(bruto.byteOffset, bruto.byteOffset + bruto.length), respostas = [];
const p = new Pensador(JSON.parse(readFileSync(new URL("modelo.json", docs))), pesos, 60, (r) => respostas.push(r));

const milho = { ...tipico(0, 0), seca: null };
await p.pensar(1, milho);
await p.pensar(2, { ...milho, irrigado: true });
const [normal, irrigado] = respostas.filter((r) => r.tipo === "secas" && r.completa);
// a mesma conta tirando sempre 60 mm, para o vale não depender de quanto chovia em cada semana
const iguais = Array.from({ length: 41 - SECA }, (_, k) => {
  const janela = milho.chuva.slice(k, k + SECA).reduce((a, b) => a + b, 0);
  return p.calculo.prever({ ...milho, chuva: milho.chuva.map((v, i) => (i >= k && i < k + SECA ? v * (1 - 60 / janela) : v)) });
});
console.log(JSON.stringify({ plantio: milho.semana, normal, irrigado, iguais }));
