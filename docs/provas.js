// Quanto a rede acerta: só médias e erros de resultados.json, que avaliar.py calcula.
import { COR, $, num, pct, semMovimento, sorteio, suave } from "./desenho.js";

const NS = "http://www.w3.org/2000/svg";
export function svg(pai, tag, atributos = {}, texto) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(atributos)) e.setAttribute(k, v);
  if (texto !== undefined) e.textContent = texto;
  pai.append(e);
  return e;
}
/** O desenho usa a largura real da tela, para o texto não encolher no celular. */
export function tela(id, altura) {
  const s = $(id), largura = Math.max(200, Math.round(s.getBoundingClientRect().width));
  s.replaceChildren();
  s.setAttribute("viewBox", `0 0 ${largura} ${altura}`);
  s.setAttribute("height", altura);
  return [s, largura];
}

function comDica(alvo, titulo, linha) {
  const dica = $("dica");
  alvo.addEventListener("pointermove", (ev) => {
    const b = document.createElement("b");
    b.textContent = titulo;
    dica.replaceChildren(b, linha);
    dica.style.opacity = 1;
    const { width, height } = dica.getBoundingClientRect();
    dica.style.left = `${Math.max(8, Math.min(ev.clientX + 16, innerWidth - width - 8))}px`;
    dica.style.top = `${ev.clientY + height + 26 > innerHeight ? ev.clientY - height - 14 : ev.clientY + 18}px`;
  });
  alvo.addEventListener("pointerleave", () => (dica.style.opacity = 0));
}

/** Colheitadeira vista de cima, virada para a esquerda. */
function maquina(pai, cor) {
  const g = svg(pai, "g");
  svg(g, "ellipse", { cx: 28, cy: 9, rx: 38, ry: 21, fill: "#000", opacity: 0.35 });
  svg(g, "rect", { x: 6, y: -9, width: 9, height: 18, fill: "#6b5a43" });
  svg(g, "rect", { x: 13, y: -15, width: 44, height: 30, rx: 3, fill: cor });
  svg(g, "rect", { x: 17, y: -11, width: 11, height: 22, rx: 2, fill: "#2b1910" });
  svg(g, "rect", { x: 33, y: -10, width: 20, height: 20, rx: 1, fill: "#fbe3a0" });
  svg(g, "rect", { x: -2, y: -25, width: 9, height: 50, rx: 2, fill: "#f6e6bd" });
  for (let k = -22; k < 24; k += 6) svg(g, "line", { x1: -6, x2: 0, y1: k, y2: k, stroke: "#f6e6bd", "stroke-width": 2 });
  return g;
}

/** Cada máquina vem do mesmo ponto e para à distância do erro dela. A linha da esquerda é o que foi colhido de verdade. */
function corrida(modelos) {
  const estreita = innerWidth < 700, faixa = estreita ? 118 : 104, topo = 34, altura = topo + faixa * modelos.length + 34;
  const [s, L] = tela("corrida", altura), zero = 5, fim = L - (estreita ? 74 : 90), x = (v) => zero + (v / 1.2) * (fim - zero), r = sorteio(9);
  s.setAttribute("aria-label", `Erro típico em toneladas por hectare: ${modelos.map((m) => `${m.nome}, ${num(m.valor, 2)}`).join("; ")}. Menor é melhor.`);
  const palha = svg(svg(s, "defs"), "pattern", { id: "colhido", width: 22, height: 9, patternUnits: "userSpaceOnUse" });
  svg(palha, "rect", { width: 22, height: 9, fill: "#3a2616" });
  svg(palha, "line", { x1: 0, x2: 14, y1: 2.5, y2: 2.5, stroke: "#7a5b2b", "stroke-width": 1.6 });
  svg(palha, "line", { x1: 12, x2: 22, y1: 7, y2: 7, stroke: "#664a24", "stroke-width": 1.6 });
  const menor = Math.min(...modelos.map((m) => m.valor));
  const carros = modelos.map((m, k) => {
    const y = topo + k * faixa, meio = y + (estreita ? 74 : 60), destaque = k === modelos.length - 1;
    const nome = svg(s, "text", { x: zero + 12, y: y + 22, style: `font-size:${estreita ? 16 : 18}px;font-weight:700` }, m.nome);
    if (m.detalhe) svg(estreita ? s : nome, estreita ? "text" : "tspan", { class: "eixo", ...(estreita ? { x: zero + 12, y: y + 42 } : { dx: 12 }), style: "font-weight:400;font-size:15px" }, m.detalhe);
    svg(s, "rect", { x: zero, y: meio - 24, width: L - zero, height: 48, fill: "url(#colhido)" });
    const resta = svg(s, "rect", { x: zero, y: meio - 24, height: 48, fill: destaque ? COR.trigo : COR.argila });
    const pes = svg(s, "g", { fill: destaque ? "#fbe3a0" : COR.barro, opacity: 0.75 });
    const lista = Array.from({ length: Math.round((x(m.valor) - zero) / 5) }, () => {
      const px = zero + 6 + r() * (x(m.valor) - zero - 14);
      return svg(pes, "ellipse", { cx: px, cy: meio - 20 + r() * 40, rx: 3.4, ry: 1.5 });
    });
    const carro = maquina(s, destaque ? "#6f8f34" : "#8b5a3a");
    const valor = svg(s, "text", { class: "cheio", y: meio + 13, style: `font-size:${estreita ? 32 : 40}px;fill:${destaque ? COR.trigo : COR.palha}` });
    comDica(resta, `${num(m.valor, 3)} t/ha de erro típico`, m.nome);
    valor.textContent = num(m.valor, 2);
    return (t) => {
      const v = Math.max(m.valor, 1.2 - (1.2 - menor) * suave(t)), px = x(v); // andam juntas; cada uma para no seu erro
      resta.setAttribute("width", px - zero);
      carro.setAttribute("transform", `translate(${px + 4} ${meio})`);
      const cabe = px + 76 + (estreita ? 62 : 80) < L;
      valor.setAttribute("x", cabe ? px + 74 : px - 18);
      valor.setAttribute("text-anchor", cabe ? "start" : "end");
      if (t >= 1) lista.forEach((e) => e.removeAttribute("opacity"));
    };
  });
  svg(s, "line", { x1: zero, x2: zero, y1: topo - 8, y2: altura - 26, stroke: COR.palha, "stroke-width": 4 });
  svg(s, "text", { x: 0, y: 16 }, "o que foi colhido de verdade");
  svg(s, "text", { x: L, y: altura - 4, "text-anchor": "end", class: "eixo" }, estreita ? "erro em t/ha: mais perto é melhor" : "erro típico em t/ha: quanto mais perto da linha, melhor");
  const pintar = (t) => carros.forEach((c) => c(t));
  pintar(1);
  if (semMovimento.matches) return;
  let correu = false;
  new IntersectionObserver(([e], olho) => {
    if (!e.isIntersecting || correu) return;
    correu = true;
    olho.disconnect();
    const inicio = performance.now(), passo = (agora) => {
      const t = Math.min(1, (agora - inicio) / 1700);
      pintar(t);
      if (t < 1) requestAnimationFrame(passo);
    };
    requestAnimationFrame(passo);
  }, { threshold: 0.35 }).observe(s);
}

const TONS = { milho: COR.trigo, soja: COR.folha, trigo: "#f0d9c0" };
/** Três quadros, um por cultura, cada um na própria escala: é dentro da cultura que a previsão precisa acertar. */
function decis(culturas) {
  const larga = $("decis").clientWidth, vao = larga < 420 ? 24 : 30, lado = (larga - 30 - 2 * vao) / 3, topo = 34, base = topo + Math.min(202, lado * 1.12);
  const [s, L] = tela("decis", base + 64);
  s.setAttribute("aria-label", "Colheita prevista e colhida em dez grupos de talhões de cada cultura. Os pontos ficam sobre a diagonal, em que as duas são iguais.");
  Object.entries(culturas).forEach(([nome, d], k) => {
    const e = d.rmse.rede_completa, max = Math.max(...d.decis.flat()) * 1.1, x0 = 30 + k * (lado + vao);
    const x = (v) => x0 + (v / max) * lado, y = (v) => base - (v / max) * (base - topo), marca = max > 5 ? [0, 2, 4, 6] : [0, 1, 2, 3];
    svg(s, "rect", { x: x0, y: topo, width: lado, height: base - topo, fill: COR.terra });
    svg(s, "path", { d: `M${x(0)} ${y(e)}L${x(max - e)} ${y(max)}H${x(max)}V${y(max - e)}L${x(e)} ${y(0)}H${x(0)}Z`, fill: TONS[nome], opacity: 0.16 });
    svg(s, "line", { x1: x(0), y1: y(0), x2: x(max), y2: y(max), stroke: COR.apagado, "stroke-width": 1.5 });
    for (const [p, c] of d.decis) comDica(svg(s, "circle", { cx: x(p), cy: y(c), r: L < 420 ? 4 : 6, fill: TONS[nome], stroke: COR.noite, "stroke-width": 1.5 }), `${nome}: colhido ${num(c, 2)} t/ha`, `previsto ${num(p, 2)} t/ha`);
    if (lado > 90) {
      svg(s, "text", { x: x0 + 8, y: topo + 20, class: "eixo" }, "colhido");
      svg(s, "text", { x: x0 + lado - 8, y: base - 9, "text-anchor": "end", class: "eixo" }, "previsto");
    }
    svg(s, "text", { x: x0, y: topo - 12, style: `fill:${TONS[nome]};font-weight:700;font-size:18px` }, nome);
    for (const v of marca) {
      svg(s, "text", { x: x(v), y: base + 22, "text-anchor": "middle", class: "eixo" }, v);
      if (v) svg(s, "text", { x: x0 - 7, y: y(v) + 5, "text-anchor": "end", class: "eixo" }, v);
    }
  });
  svg(s, "text", { x: 30, y: base + 48, class: "eixo" }, "em t/ha");
}

/** Quatro combinações de dados, em um quadro de dois por dois: o lado do quadrado é o erro. */
function fontes(f) {
  const [s, L] = tela("fontes", $("fontes").clientWidth < 420 ? 250 : 330), nomeado = L < 420 ? 62 : 92, celula = (L - nomeado) / 2, alto = L < 420 ? 104 : 138, escala = Math.min(alto - 14, celula * 0.62) / 0.81;
  s.setAttribute("aria-label", `Erro do LightGBM em t/ha: só com a tabela, ${num(f.tabela, 2)}; com a chuva, ${num(f["tabela + chuva"], 2)}; com o mapa, ${num(f["tabela + mapa"], 2)}; com os dois, ${num(f["as três"], 2)}.`);
  ["sem o mapa", "com o mapa"].forEach((t, k) => svg(s, "text", { x: nomeado + k * celula, y: 14, class: "eixo" }, t));
  ["sem a", "com a"].forEach((t, k) => ["", "chuva"].forEach((u, j) => svg(s, "text", { x: 0, y: 48 + k * (alto + 14) + j * 19, class: "eixo" }, u || t)));
  [["tabela", 0, 0], ["tabela + mapa", 1, 0], ["tabela + chuva", 0, 1], ["as três", 1, 1]].forEach(([k, c, l]) => {
    const v = f[k], lado = v * escala, x = nomeado + c * celula, y = 28 + l * (alto + 14), forte = k === "as três", maximo = 0.81 * escala;
    svg(s, "rect", { x, y, width: maximo, height: maximo, fill: "url(#colhido)", opacity: 0.55 });
    svg(s, "rect", { x, y: y + maximo - lado, width: lado, height: lado, fill: forte ? COR.trigo : COR.argila });
    svg(s, "text", { x: x + 9, y: y + maximo - 11, class: "cheio", style: `font-size:${L < 420 ? 19 : 32}px;fill:${COR.noite}` }, num(v, 2));
  });
}

export function mostrarProvas(dados) {
  const m = Object.fromEntries(dados.modelos.map((l) => [l.id, l])), melhor = m[dados.referencia], c = dados.comparacoes.rede_x_lightgbm;
  $("t4").textContent = `A rede erra ${pct(c.reducao)} menos que o melhor modelo de comparação`;
  $("lide-prova").textContent = `Os ${num(dados.talhoes, 0)} talhões da base foram divididos em cinco partes, e cada parte foi prevista por redes treinadas só com as outras quatro. A colheita média é de 3,2 t/ha. O modelo de comparação é o LightGBM, uma combinação de árvores de decisão, na melhor de 16 configurações.`;
  corrida([{ nome: "Média da cultura", valor: m.media.rmse, detalhe: "sem modelo nenhum" }, { nome: "LightGBM ajustado", valor: melhor.rmse, detalhe: "recebe chuva e mapa já resumidos" },
    { nome: "Rede neural", valor: m.rede_completa.rmse, detalhe: "lê a tabela, a chuva e o mapa" }]);
  $("dentro").textContent = `Só saber a cultura já explica ${pct(dados.r2_so_cultura)} da variação. Do que sobra, a rede explica ${pct(m.rede_completa.explicado_dentro_da_cultura)}. Cada ponto é um décimo dos talhões, na escala da cultura; a faixa é o erro típico.`;
  decis(dados.culturas);
  fontes(dados.fontes);
}
