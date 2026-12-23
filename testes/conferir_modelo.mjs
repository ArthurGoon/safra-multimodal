// Compara a rede do navegador com o PyTorch: node conferir_modelo.mjs <pasta do modelo> <conferencia.json>
import { readFileSync } from "node:fs";
import { Rede } from "../docs/rede.js";

const [pasta, arquivo] = process.argv.slice(2);
const bruto = readFileSync(`${pasta}/modelo.bin`);
const rede = new Rede(JSON.parse(readFileSync(`${pasta}/modelo.json`)), bruto.buffer.slice(bruto.byteOffset, bruto.byteOffset + bruto.length));
const casos = JSON.parse(readFileSync(arquivo));
console.log(JSON.stringify(casos.map((c) => Math.abs(rede.prever(c) - c.previsto))));
