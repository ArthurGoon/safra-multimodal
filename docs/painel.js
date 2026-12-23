// Painel da previsão de safra. O modelo roda aqui mesmo (rede.js), com talhões fictícios (talhao.js).
import { CULTURAS, LADO, Rede, SEMANAS } from "./rede.js";
import { MAX_MANCHAS, aguaNaJanela, chuvaTipica, desenharMapa, tipico } from "./talhao.js";
import { contribuicoes, Calculadora } from "./calculo.js";

const NS = "http://www.w3.org/2000/svg";
const NOMES = { milho: "Milho", soja: "Soja", trigo: "Trigo" };
const $ = (id) => document.getElementById(id);
const cor = (nome) => getComputedStyle(document.documentElement).getPropertyValue(`--${nome}`).trim();
const num = (v, casas = 1) => v.toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });
const comSinal = (v, casas = 1) => {
  const t = num(Math.abs(v), casas);
  return Number(Math.abs(v).toFixed(casas)) === 0 ? t : `${v > 0 ? "+" : "−"}${t}`;
};
const pct = (v) => `${Math.round(100 * v)}%`;

// Só um quarto da chuva normal nas 12 semanas depois do plantio
const seca = (t) => t.chuva.map((v, i) => (i >= t.semana && i < t.semana + 12 ? v * 0.25 : v));
const FALHAS = [[3, 3], [4, 10], [8, 6], [11, 12], [12, 3]];
const SITUACOES = {
  "Seca e falhas no mapa": (t) => ({ solo: 0.7, chuva: seca(t), manchas: FALHAS }),
  "Talhão típico": () => ({}),
  "Seca depois do plantio": (t) => ({ chuva: seca(t) }),
  "A mesma seca, com irrigação": (t) => ({ irrigado: true, chuva: seca(t) }),
  "Mapa com muitas falhas": () => ({ manchas: FALHAS }),
  "Mapa só com linhas finas": () => ({ manchas: [], linhas: [[1, 2, 13, 6], [3, 14, 14, 9], [14, 1, 6, 12]] }),
  "Soja com adubo demais": () => ({ cultura: 1, adubo: 320 }),
};

const ITENS = {
  adubo: { nome: "Adubo", unidade: "kg/ha", valores: Array.from({ length: 17 }, (_, i) => 20 * i), aplicar: (t, v) => ({ ...t, adubo: v }), atual: (t) => t.adubo },
  agua: { nome: "Chuva", unidade: "mm de 2 a 11 semanas depois do plantio", valores: Array.from({ length: 19 }, (_, i) => 60 + 40 * i), aplicar: comAgua, atual: (t) => aguaNaJanela(t.chuva, t.semana) },
  manchas: { nome: "Manchas no mapa", unidade: "manchas", valores: Array.from({ length: MAX_MANCHAS + 1 }, (_, i) => i), aplicar: (t, v) => ({ ...t, manchas: comManchas(t.manchas, v) }), atual: (t) => t.manchas.length },
  solo: { nome: "Solo", unidade: "índice de qualidade", valores: Array.from({ length: 10 }, (_, i) => 0.05 + 0.1 * i), aplicar: (t, v) => ({ ...t, solo: v }), atual: (t) => t.solo },
  semana: { nome: "Semana do plantio", unidade: "semana da temporada", valores: Array.from({ length: 20 }, (_, i) => i + 1), aplicar: (t, v) => ({ ...t, semana: v }), atual: (t) => t.semana },
};
// Chuva normal da região, aumentada ou reduzida até somar os milímetros pedidos na janela que mais pesa
function comAgua(t, mm) {
  const normal = chuvaTipica(t.regiao), escala = mm / aguaNaJanela(normal, t.semana);
  return { ...t, chuva: normal.map((v) => v * escala) };
}
const LUGARES = [[4, 4], [10, 11], [4, 11], [11, 4], [7, 8], [2, 7], [13, 8]];
function comManchas(atuais, n) {
  const livres = LUGARES.filter(([a, b]) => !atuais.some(([c, d]) => Math.hypot(a - c, b - d) < 3));
  const outros = LUGARES.filter((l) => !livres.includes(l));
  return [...atuais, ...livres, ...outros].slice(0, n);
}

let calculo, dados, estado, fator = 100, desenho = "mancha", item = "adubo", culturaDecis = "milho", pedido = 0;

// ---------- desenho ----------
function svg(pai, tag, atributos = {}, texto) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(atributos)) e.setAttribute(k, v);
  if (texto !== undefined) e.textContent = texto;
  pai.append(e);
  return e;
}
// O desenho usa a largura real da tela, para o texto não encolher no celular.
function tela(id, altura) {
  const s = $(id), largura = Math.max(260, Math.round(s.getBoundingClientRect().width));
  s.replaceChildren();
  s.setAttribute("viewBox", `0 0 ${largura} ${altura}`);
  s.setAttribute("height", altura);
  return [s, largura];
}
function comDica(alvo, titulo, ...linhas) {
  alvo.addEventListener("pointermove", (ev) => {
    const d = $("dica"), b = document.createElement("b");
    b.textContent = titulo;
    d.replaceChildren(b, ...linhas.flatMap((l) => [document.createTextNode(l), document.createElement("br")]));
    d.style.opacity = 1;
    const { width, height } = d.getBoundingClientRect();
    d.style.left = `${Math.max(8, Math.min(ev.clientX + 14, innerWidth - width - 8))}px`;
    d.style.top = `${ev.clientY + height + 24 > innerHeight ? ev.clientY - height - 12 : ev.clientY + 16}px`;
  });
  alvo.addEventListener("pointerleave", () => ($("dica").style.opacity = 0));
}
function opcoes(select, itens) {
  select.replaceChildren(...itens.map(([valor, nome]) => new Option(nome, valor)));
}
function marcas(max, n = 4) {
  const bruto = max / n, base = 10 ** Math.floor(Math.log10(bruto));
  const passo = [1, 2, 2.5, 5, 10].map((k) => k * base).find((v) => v >= bruto);
  return Array.from({ length: Math.floor(max / passo + 1e-9) + 1 }, (_, i) => i * passo);
}

const CHUVA = { altura: 190, topo: 24, base: 160, esquerda: 34, max: 120 };
function desenharChuva() {
  const [s, L] = tela("chuva", CHUVA.altura), { topo, base, esquerda, max } = CHUVA;
  const passo = (L - esquerda) / SEMANAS, x = (i) => esquerda + i * passo, y = (v) => base - (Math.min(v, max) / max) * (base - topo);
  const p = estado.semana - 1;
  svg(s, "rect", { x: x(p + 2), y: topo - 4, width: 10 * passo, height: base - topo + 4, fill: cor("painel") });
  for (const v of [0, 40, 80, 120]) {
    svg(s, "line", { x1: esquerda, x2: L, y1: y(v), y2: y(v), stroke: cor("linha") });
    svg(s, "text", { x: esquerda - 6, y: y(v) + 5, "text-anchor": "end", class: "eixo" }, v);
  }
  estado.chuva.forEach((v, i) => {
    const conta = i >= p + 2 && i < p + 12, h = Math.max(1, base - y(v));
    svg(s, "rect", { x: x(i) + 1, y: base - h, width: Math.max(1, passo - 2), height: h, rx: 1.5, fill: conta ? cor("mais") : cor("contexto") });
  });
  svg(s, "line", { x1: x(p), x2: x(p), y1: topo - 8, y2: base, stroke: cor("tinta"), "stroke-width": 2 });
  svg(s, "text", { x: x(p) + 5, y: topo - 9 }, "plantio");
  svg(s, "text", { x: esquerda, y: topo - 9, "text-anchor": "end", class: "eixo" }, p > 3 ? "mm" : "");
  for (const k of [1, 10, 20, 30, 40]) svg(s, "text", { x: x(k - 0.5), y: base + 20, "text-anchor": k === 40 ? "end" : "middle", class: "eixo" }, k === 40 ? "40ª sem." : k);
}
function arrastarChuva(ev) {
  const caixa = $("chuva").getBoundingClientRect(), { topo, base, esquerda, max } = CHUVA;
  const i = Math.floor(((ev.clientX - caixa.left - esquerda) / (caixa.width - esquerda)) * SEMANAS);
  if (i < 0 || i >= SEMANAS) return;
  const v = ((base - (ev.clientY - caixa.top)) / (base - topo)) * max;
  mudar({ chuva: estado.chuva.map((c, k) => (k === i ? Math.round(Math.min(max, Math.max(0, v))) : c)) });
}

const VERDES = [[0, [250, 252, 247]], [90, [161, 217, 155]], [170, [49, 163, 84]], [255, [0, 68, 27]]];
function verde(v) {
  const k = Math.max(1, VERDES.findIndex(([a]) => v <= a)), [a, ca] = VERDES[k - 1], [b, cb] = VERDES[k];
  return ca.map((c, i) => Math.round(c + ((cb[i] - c) * (v - a)) / (b - a)));
}
function pintarMapa() {
  const mapa = desenharMapa(estado.solo, estado.manchas, estado.linhas);
  const contexto = $("mapa").getContext("2d"), imagem = contexto.createImageData(LADO, LADO);
  mapa.forEach((v, i) => imagem.data.set([...verde(v), 255], 4 * i));
  contexto.putImageData(imagem, 0, 0);
  const n = estado.manchas.length, m = estado.linhas.length;
  $("v-mapa").textContent = `${n || "Nenhuma"} ${n > 1 ? "manchas" : "mancha"} e ${m || "nenhuma"} ${m > 1 ? "linhas finas" : "linha fina"}.${n >= MAX_MANCHAS ? " É o máximo que aparece na base." : ""}`;
}
function clicarMapa(ev) {
  const caixa = $("mapa").getBoundingClientRect();
  const i = Math.min(LADO - 1, Math.floor(((ev.clientY - caixa.top) / caixa.height) * LADO));
  const j = Math.min(LADO - 1, Math.floor(((ev.clientX - caixa.left) / caixa.width) * LADO));
  if (desenho === "mancha" && estado.manchas.length < MAX_MANCHAS) mudar({ manchas: [...estado.manchas, [i, j]] });
  if (desenho === "linha" && estado.linhas.length < 5) {
    // cada linha nova muda de direção e passa pelo ponto clicado
    const angulo = 0.5 + 1.1 * estado.linhas.length, di = 6 * Math.sin(angulo), dj = 6 * Math.cos(angulo);
    mudar({ linhas: [...estado.linhas, [i - di, j - dj, i + di, j + dj]] });
  }
}

function desenharPartes(p) {
  const nomes = [["lavoura", "Lavoura"], ["chuva", "Chuva"], ["mapa", "Mapa"]];
  const [s, L] = tela("partes", 150), meio = 78 + (L - 78) / 2, maior = Math.max(0.5, ...nomes.map(([k]) => Math.abs(p[k])));
  const escala = ((L - 78) / 2 - 62) / maior;
  svg(s, "line", { x1: meio, x2: meio, y1: 0, y2: 132, stroke: cor("tinta") });
  nomes.forEach(([k, nome], i) => {
    const v = p[k], w = Math.abs(v) * escala, y = 6 + 44 * i, texto = comSinal(v, 2);
    svg(s, "text", { x: 0, y: y + 21 }, nome);
    svg(s, "rect", { x: v < 0 ? meio - w : meio, y, width: w, height: 30, rx: 4, fill: v < 0 ? cor("menos") : cor("mais") });
    svg(s, "text", { x: v < 0 ? meio - w - 6 : meio + w + 6, y: y + 21, "text-anchor": v < 0 ? "end" : "start" }, texto);
  });
}

// ---------- cálculo e textos ----------
function avisos() {
  const agua = Math.round(aguaNaJanela(estado.chuva, estado.semana)), [minimo, maximo] = dados.chuva_comum;
  if (agua > maximo) return `Chuva extrema: ${agua} mm na fase que mais pesa. Só 1% dos talhões da base passou de ${maximo} mm, então a rede tem poucos exemplos e a previsão vale menos. Perdas por alagamento não estão bem representadas.`;
  if (agua >= minimo) return "";
  return estado.irrigado ? `Seca extrema: ${agua} mm na fase que mais pesa. Só 1% dos talhões da base recebeu menos de ${minimo} mm, então a previsão vale menos.` : "";
}

/** Sem irrigação e quase sem chuva, a base não tem exemplos e qualquer número seria chute. */
const semEstimativa = () => !estado.irrigado && aguaNaJanela(estado.chuva, estado.semana) < dados.chuva_comum[0];

function mostrarSemEstimativa() {
  const agua = Math.round(aguaNaJanela(estado.chuva, estado.semana));
  $("previsao").textContent = "Sem estimativa";
  $("faixa").textContent = `Faltou água: ${agua} mm de 2 a 11 semanas depois do plantio, sem irrigação. Só 1% dos talhões da base recebeu menos de ${dados.chuva_comum[0]} mm, então a rede não aprendeu o que acontece aqui. Em uma lavoura real, a perda pode ser quase total.`;
  $("diferenca").textContent = "Aumente a chuva ou ligue a irrigação para voltar a ver a previsão.";
  $("fixo").textContent = "Sem estimativa: faltou água";
  $("partes-nota").textContent = "";
  for (const id of ["partes", "curva"]) $(id).replaceChildren();
  for (const id of ["alerta", "compensa"]) $(id).hidden = true;
}

function calcular() {
  if (semEstimativa()) return mostrarSemEstimativa();
  const nome = CULTURAS[estado.cultura], base = tipico(estado.cultura, estado.regiao);
  const { atual, referencia, partes } = contribuicoes(calculo, estado, base);
  const erro = dados.culturas[nome].erro_90_painel;
  $("previsao").textContent = `${num(atual)} t/ha`;
  $("faixa").textContent = `Em 9 de cada 10 talhões de ${nome}, o colhido fica a até ${num(erro)} t/ha do previsto: aqui, entre ${num(Math.max(0.1, atual - erro))} e ${num(atual + erro)}.`;
  const d = atual - referencia;
  $("diferenca").textContent = Math.abs(d) < 0.05
    ? `Praticamente igual ao talhão típico de ${nome} nesta região (${num(referencia)} t/ha).`
    : `${pct(Math.abs(d) / referencia)} ${d > 0 ? "acima" : "abaixo"} do talhão típico de ${nome} nesta região (${num(referencia)} t/ha).`;
  $("partes-nota").textContent = `Toneladas por hectare a mais ou a menos que o talhão típico de ${nome}.`;
  $("fixo").innerHTML = `<b>${num(atual)} t/ha</b>${Math.abs(d) < 0.05 ? ", como o talhão típico" : `, ${pct(Math.abs(d) / referencia)} ${d > 0 ? "acima" : "abaixo"} do talhão típico`}`;
  const alerta = avisos();
  $("alerta").hidden = !alerta;
  $("alerta").textContent = alerta;
  desenharPartes(partes);
  $("compensa").hidden = !(estado.irrigado && partes.chuva < -0.1);
}

async function desenharCurva(vez) {
  if (semEstimativa() && item !== "agua") return $("curva").replaceChildren();
  const { nome, unidade, valores, aplicar, atual } = ITENS[item], pontos = [];
  $("curva").style.opacity = 0.35;
  for (const v of valores) {
    if (vez !== pedido) return;
    pontos.push([v, calculo.prever(aplicar(estado, v))]);
    await new Promise((ok) => setTimeout(ok));
  }
  if (vez !== pedido) return;
  $("curva").style.opacity = 1;
  const [s, L] = tela("curva", 290), esquerda = 38, base = 232, topo = 12, direita = L - 14;
  const maxY = Math.max(...pontos.map((p) => p[1])) * 1.12, [a, b] = [valores[0], valores.at(-1)];
  const x = (v) => esquerda + ((v - a) / (b - a)) * (direita - esquerda), y = (v) => base - (v / maxY) * (base - topo);
  for (const v of marcas(maxY)) {
    svg(s, "line", { x1: esquerda, x2: direita, y1: y(v), y2: y(v), stroke: cor("linha") });
    svg(s, "text", { x: esquerda - 8, y: y(v) + 5, "text-anchor": "end", class: "eixo" }, num(v, v % 1 ? 1 : 0));
  }
  const casas = item === "solo" ? 2 : 0, cada = Math.ceil(valores.length / (L < 500 ? 5 : 9));
  pontos.forEach(([v], i) => i % cada === 0 && svg(s, "text", { x: x(v), y: base + 22, "text-anchor": "middle", class: "eixo" }, num(v, casas)));
  svg(s, "text", { x: (esquerda + direita) / 2, y: base + 46, "text-anchor": "middle", class: "eixo" }, `${nome} (${unidade})`);
  svg(s, "path", { d: pontos.map((p, i) => `${i ? "L" : "M"}${x(p[0])},${y(p[1])}`).join(""), fill: "none", stroke: cor("mais"), "stroke-width": 2.5, "stroke-linejoin": "round" });
  const aqui = Math.min(b, Math.max(a, atual(estado))), valor = calculo.prever(estado);
  if (!semEstimativa()) svg(s, "circle", { cx: x(aqui), cy: y(valor), r: 7, fill: cor("menos"), stroke: "#fff", "stroke-width": 2 });
  if (!semEstimativa()) svg(s, "text", { x: x(aqui), y: y(valor) - 14, "text-anchor": x(aqui) < 80 ? "start" : x(aqui) > L - 80 ? "end" : "middle" }, `${num(valor)} t/ha`);
  const faixa = (direita - esquerda) / (pontos.length - 1);
  pontos.forEach(([v, p]) => comDica(svg(s, "rect", { x: x(v) - faixa / 2, y: topo, width: faixa, height: base - topo, fill: "transparent" }),
    `${num(p, 2)} t/ha`, `${nome}: ${num(v, casas)} ${unidade}`));
}

// Mudança feita à mão: o talhão deixa de ser uma das situações prontas.
function mudar(novo) {
  estado = { ...estado, ...novo };
  $("situacao").value = "";
  atualizar();
}

let espera;
function atualizar() {
  $("cultura").value = estado.cultura;
  $("regiao").value = estado.regiao;
  $("solo").value = estado.solo;
  $("adubo").value = estado.adubo;
  $("irrigado").checked = estado.irrigado;
  $("semana").value = estado.semana;
  $("fator").value = fator;
  $("v-solo").textContent = num(estado.solo, 2);
  $("v-adubo").textContent = `${estado.adubo} kg/ha`;
  $("v-semana").textContent = `${estado.semana}ª`;
  const editada = estado.chuva.some((v, i) => Math.abs(v - (chuvaTipica(estado.regiao)[i] * fator) / 100) > 0.5);
  $("v-fator").textContent = editada ? "alterada por semana" : fator === 100 ? "normal" : `${fator}% do normal`;
  desenharChuva();
  pintarMapa();
  const vez = ++pedido;
  clearTimeout(espera);
  espera = setTimeout(() => {
    calcular();
    desenharCurva(vez);
  }, 40);
}

// ---------- resultados agregados ----------
function barras(id, linhas, destaque) {
  const [s, L] = tela(id, linhas.length * 56), maior = Math.max(...linhas.map((l) => l.valor));
  linhas.forEach(({ nome, valor, dica }, i) => {
    const y = 56 * i, w = (valor / maior) * (L - 60);
    svg(s, "text", { x: 0, y: y + 15 }, nome);
    const barra = svg(s, "rect", { x: 0, y: y + 22, width: w, height: 20, rx: 4, fill: i === destaque ? cor("mais") : cor("contexto") });
    svg(s, "text", { x: w + 8, y: y + 38 }, num(valor, 2));
    comDica(barra, `${num(valor, 3)} t/ha`, dica ?? nome);
  });
}

function desenharDecis() {
  const pontos = dados.culturas[culturaDecis].decis, [s, L] = tela("decis", 300), esquerda = 38, base = 248, topo = 10, direita = L - 10;
  const max = Math.max(...pontos.flat()) * 1.08, x = (v) => esquerda + (v / max) * (direita - esquerda), y = (v) => base - (v / max) * (base - topo);
  for (const v of marcas(max)) {
    svg(s, "line", { x1: esquerda, x2: direita, y1: y(v), y2: y(v), stroke: cor("linha") });
    svg(s, "text", { x: esquerda - 8, y: y(v) + 5, "text-anchor": "end", class: "eixo" }, num(v, v % 1 ? 1 : 0));
    svg(s, "text", { x: x(v), y: base + 20, "text-anchor": "middle", class: "eixo" }, num(v, v % 1 ? 1 : 0));
  }
  svg(s, "line", { x1: x(0), y1: y(0), x2: x(max), y2: y(max), stroke: cor("contexto"), "stroke-width": 2 });
  svg(s, "text", { x: direita, y: base + 42, "text-anchor": "end", class: "eixo" }, "previsto (t/ha)");
  svg(s, "text", { x: esquerda + 6, y: topo + 8, class: "eixo" }, "colhido (t/ha)");
  for (const [p, c] of pontos) comDica(svg(s, "circle", { cx: x(p), cy: y(c), r: 6, fill: cor("mais"), stroke: "#fff", "stroke-width": 2 }), `Colhido: ${num(c, 2)} t/ha`, `Previsto: ${num(p, 2)} t/ha`);
}

function resultados() {
  const m = Object.fromEntries(dados.modelos.map((l) => [l.id, l])), c = dados.comparacoes.rede_x_lightgbm;
  const melhor = m[dados.referencia];
  $("acerta").textContent = `Foram ${num(dados.talhoes, 0)} talhões divididos em cinco partes, e cada parte foi prevista por redes treinadas só com as outras quatro. O erro típico da rede é de ${num(m.rede_completa.rmse, 2)} t/ha, ${pct(c.reducao)} menor que o do melhor modelo de comparação.`;
  barras("modelos", [
    { nome: "Rede neural (GRU na chuva)", valor: m.rede_completa.rmse },
    { nome: "Rede neural, com convoluções na chuva", valor: m.rede_chuva_cnn.rmse },
    { nome: "LightGBM ajustado", valor: melhor.rmse },
    { nome: "LightGBM sem as medidas das manchas", valor: m.lightgbm_simples.rmse },
    { nome: "Média da cultura", valor: m.media.rmse }], 0);
  const f = dados.fontes;
  barras("fontes", [
    { nome: "Só a cultura", valor: m.media.rmse }, { nome: "Dados da lavoura", valor: f.tabela },
    { nome: "Lavoura e chuva", valor: f["tabela + chuva"] }, { nome: "Lavoura e mapa", valor: f["tabela + mapa"] },
    { nome: "Lavoura, chuva e mapa", valor: f["as três"] }], 4);
  desenharDecis();
  const linhas = CULTURAS.map((k) => [k, dados.culturas[k]]).map(([k, d]) =>
    `<tr><td>${NOMES[k]}</td><td class="n">${num(d.media)}</td><td class="n">${num(d.rmse.rede_completa, 2)}</td><td class="n">${pct(d.erro_mediano_pct)}</td><td class="n">${pct(d.explicado.rede_completa)}</td></tr>`);
  $("tabela").innerHTML = `<table><thead><tr><th>Cultura</th><th class="n">Colheita média</th><th class="n">Erro típico</th><th class="n">Erro mediano</th><th class="n">Variação explicada</th></tr></thead><tbody>${linhas.join("")}</tbody></table>
    <p class="nota" style="margin-top:12px">Colheita e erro típico em t/ha. Variação explicada: quanto das diferenças entre talhões da mesma cultura a rede acerta, de 0% a 100%.</p>`;
}

// ---------- início ----------
function escolher(situacao) {
  const cultura = estado?.cultura ?? 0, regiao = estado?.regiao ?? 0;
  const mudanca = SITUACOES[situacao](tipico(cultura, regiao));
  estado = { ...tipico(mudanca.cultura ?? cultura, regiao), ...mudanca };
  fator = 100;
  $("situacao").value = situacao;
  atualizar();
}

async function iniciar() {
  const [descricao, pesos, numeros] = await Promise.all([
    fetch("modelo.json").then((r) => r.json()), fetch("modelo.bin").then((r) => r.arrayBuffer()), fetch("resultados.json").then((r) => r.json())]);
  calculo = new Calculadora(new Rede(descricao, pesos));
  dados = numeros;
  $("painel").hidden = false;
  $("origem").textContent = `A rede desta página foi treinada com 12.800 talhões e testada em outros ${num(dados.modelo_do_painel.talhoes, 0)}, com erro típico de ${num(dados.modelo_do_painel.rmse, 2)} t/ha. A faixa ao lado da previsão vem desse teste.`;
  opcoes($("situacao"), Object.keys(SITUACOES).map((n) => [n, n]));
  const montado = new Option("Montado por você", "");
  montado.hidden = true;
  $("situacao").append(montado);
  opcoes($("cultura"), CULTURAS.map((c, i) => [i, NOMES[c]]));
  opcoes($("regiao"), Array.from({ length: 12 }, (_, i) => [i, `Região ${i + 1}`]));

  $("situacao").addEventListener("change", (e) => escolher(e.target.value));
  $("voltar").addEventListener("click", () => escolher("Talhão típico"));
  $("cultura").addEventListener("change", (e) => { mudar({ cultura: +e.target.value }); });
  $("regiao").addEventListener("change", (e) => {
    const regiao = +e.target.value;
    mudar({ regiao, chuva: chuvaTipica(regiao).map((v) => (v * fator) / 100) });
  });
  for (const id of ["solo", "adubo", "semana"]) $(id).addEventListener("input", (e) => { mudar({ [id]: +e.target.value }); });
  $("irrigado").addEventListener("change", (e) => { mudar({ irrigado: e.target.checked }); });
  $("fator").addEventListener("input", (e) => {
    fator = +e.target.value;
    mudar({ chuva: chuvaTipica(estado.regiao).map((v) => (v * fator) / 100) });
  });
  let arrastando = false;
  $("chuva").addEventListener("pointerdown", (e) => { arrastando = true; arrastarChuva(e); });
  addEventListener("pointermove", (e) => arrastando && arrastarChuva(e));
  for (const fim of ["pointerup", "pointercancel"]) addEventListener(fim, () => (arrastando = false));
  $("mapa").addEventListener("click", clicarMapa);
  $("limpar").addEventListener("click", () => { mudar({ manchas: [], linhas: [] }); });
  for (const b of document.querySelectorAll("[data-tipo]")) b.addEventListener("click", () => {
    desenho = b.dataset.tipo;
    for (const o of document.querySelectorAll("[data-tipo]")) o.setAttribute("aria-pressed", o === b);
  });
  abas("itens", Object.entries(ITENS).map(([k, v]) => [k, v.nome]), () => item, (k) => { item = k; desenharCurva(++pedido); });
  abas("abas-cultura", CULTURAS.map((c) => [c, NOMES[c]]), () => culturaDecis, (k) => { culturaDecis = k; desenharDecis(); });
  // No celular, a previsão fica visível enquanto a pessoa mexe nos controles.
  new IntersectionObserver(([e]) => $("fixo").classList.toggle("ligado", e.isIntersecting)).observe(document.querySelector(".fontes"));
  let largura = innerWidth;
  addEventListener("resize", () => { if (innerWidth !== largura) { largura = innerWidth; atualizar(); resultados(); } });
  escolher(Object.keys(SITUACOES)[0]);
  resultados();
}
function abas(id, itens, atual, escolha) {
  $(id).replaceChildren(...itens.map(([valor, nome]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = nome;
    b.setAttribute("aria-pressed", valor === atual());
    b.addEventListener("click", () => {
      for (const o of $(id).children) o.setAttribute("aria-pressed", o === b);
      escolha(valor);
    });
    return b;
  }));
}

iniciar().catch((erro) => {
  console.error(erro);
  $("painel").hidden = true;
  $("falha").hidden = false;
});
