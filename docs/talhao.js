// Talhões fictícios: chuva e mapa desenhados por fórmula, com médias e variações parecidas com as da base.
import { LADO, SEMANAS } from "./rede.js";

// Curva média de chuva (mm por semana) de cada região: constante, seno e cosseno de uma volta em 40 semanas.
const ESTACAO = [[34, 17, 9], [36, 18, -8], [32, 17, -1], [37, 21, 2], [31, 17, 2], [28, 12, -9], [27, 9, -11],
  [26, 13, 7], [31, 16, -7], [30, 16, 4], [34, 9, -16], [22, 7, -10]];
// Semanas mais secas e mais chuvosas que a média, sempre as mesmas.
const VARIACAO = [1.1, 0.7, 1.4, 0.8, 1.3, 0.6, 1.2, 0.9, 1.5, 0.5];

export const MAX_MANCHAS = 7; // a base quase não tem talhões com mais que isso
export const ENTRE_MANCHAS = 3.8; // distância mínima entre duas falhas, em pixels: mais perto, a rede as lê como uma só
export const MAX_LINHAS = 4;
/** Maior colheita mostrada no eixo de cada cultura, em t/ha. Fica fixo para dar para comparar um gesto com o outro. */
export const EIXO = [9, 4.5, 4.5];
export const JANELA = [2, 12]; // da 3ª à 12ª semana, contando a do plantio como 1ª

export function chuvaTipica(regiao) {
  const [media, seno, cosseno] = ESTACAO[regiao];
  return Array.from({ length: SEMANAS }, (_, i) => {
    const angulo = (2 * Math.PI * (i + 1)) / SEMANAS;
    return (media + seno * Math.sin(angulo) + cosseno * Math.cos(angulo)) * VARIACAO[i % VARIACAO.length];
  });
}

/** Tira a chuva de cinco semanas seguidas, a partir da semana `inicio` (0 a 35). */
export const SECA = 5;
export const comSeca = (chuva, inicio) => (inicio == null ? chuva : chuva.map((v, i) => (i >= inicio && i < inicio + SECA ? 0 : v)));

export const aguaNaJanela = (chuva, semana) => chuva.slice(semana - 1 + JANELA[0], semana - 1 + JANELA[1]).reduce((a, b) => a + b, 0);

// sorteio com semente fixa, para o mesmo talhão ter sempre o mesmo mapa
function sorteio(semente) {
  return () => {
    semente = (semente + 0x6d2b79f5) | 0;
    let t = Math.imul(semente ^ (semente >>> 15), 1 | semente);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Mapa de 16 x 16 (0 a 255). Solo melhor deixa o talhão todo mais verde; manchas e linhas têm menos vegetação. */
export function desenharMapa(solo, manchas, linhas) {
  const r = sorteio(7), normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const mapa = new Float32Array(LADO * LADO);
  for (let i = 0; i < LADO; i++) for (let j = 0; j < LADO; j++) {
    const relevo = 14 * Math.sin(i / 5 + 0.6) + 12 * Math.cos(j / 6 - 0.4);
    let v = 72 + 104 * solo + relevo + 10 * normal();
    let falha = 0;
    for (const [a, b] of manchas) falha = Math.max(falha, 85 * Math.exp(-((i - a) ** 2 + (j - b) ** 2) / (2 * 1.1 ** 2)));
    for (const [a, b, c, d] of linhas) if (distancia(i, j, a, b, c, d) < 0.5) falha = Math.max(falha, 55);
    mapa[i * LADO + j] = Math.round(Math.min(255, Math.max(0, v - falha)));
  }
  return mapa;
}

export function distancia(i, j, a, b, c, d) {
  const comprimento = (c - a) ** 2 + (d - b) ** 2;
  const t = Math.min(1, Math.max(0, ((i - a) * (c - a) + (j - b) * (d - b)) / comprimento));
  return Math.hypot(i - a - t * (c - a), j - b - t * (d - b));
}

/** Ponto de partida do painel: valores do meio da base, sem irrigação e com duas manchas no mapa. */
export const tipico = (cultura, regiao) => ({
  cultura, regiao, solo: 0.55, area: 40, adubo: 160, semana: 10, irrigado: false, chuva: chuvaTipica(regiao),
  manchas: [[4, 4], [10, 11]], linhas: [],
});
