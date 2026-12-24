// A página: um talhão, três cenas e um número. O terreno é de terra.js, a rede roda em pensar.js.
import { CULTURAS, LADO } from "./rede.js";
import { $, COR, limitar, num, pct, semMovimento, suave } from "./desenho.js";
import { ENTRE_MANCHAS, MAX_LINHAS, MAX_MANCHAS, SECA, aguaNaJanela, chuvaTipica, comSeca, desenharMapa, distancia, tipico } from "./talhao.js";
import { Canteiro, FONTES, Rio } from "./rio.js";
import { Estacao } from "./estacao.js";
import { Terra } from "./terra.js";
import { mostrarProvas, svg, tela } from "./provas.js";

const todos = (seletor) => [...document.querySelectorAll(seletor)];
const comSinal = (v, casas = 1) => { const t = num(Math.abs(v), casas); return /[1-9]/.test(t) ? `${v > 0 ? "+" : "−"}${t}` : t; };
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const inicial = (cultura = 0) => ({ ...tipico(cultura, 0), solo: 0.6, seca: null });

let estado = inicial(), fator = 100, dados, enviar, pedido = 0, resposta, secas, mostrado = 0, alvoNumero = 0;
const RAIO = 0.2, PINCEIS = { falha: [1, 0.72, 0.5], risco: [1, 0.95, 0.75], cura: [0.8, 0.95, 0.55] };

// ---------- o talhão muda ----------
function mudar(novo, aviso) {
  estado = { ...estado, ...novo };
  terra.alvo = desenharMapa(estado.solo, estado.manchas, estado.linhas);
  terra.alvoLiso = desenharMapa(estado.solo, estado.manchas, []);
  terra.riscos = estado.linhas.map(([a, b, c, d]) => [(b + 0.5) / 8 - 1, 1 - (a + 0.5) / 8, (d + 0.5) / 8 - 1, 1 - (c + 0.5) / 8]);
  terra.plantar(estado.cultura);
  enviar?.(++pedido, estado);
  arrumarControles();
  if (dados) contarSeca();
  sujo = true;
  if (aviso) $("leitura-mapa").textContent = aviso;
  acordar();
}

function situacao() {
  const partes = [CULTURAS[estado.cultura]], n = estado.manchas.length, r = estado.linhas.length;
  partes.push(n ? plural(n, "falha", "falhas") : "sem falhas");
  if (r) partes.push(plural(r, "risco", "riscos"));
  partes.push(estado.seca === null ? "sem seca" : `seca da ${estado.seca + 1}ª à ${estado.seca + SECA}ª semana`);
  if (estado.irrigado) partes.push("irrigado");
  const t = partes.join(", ");
  return t[0].toUpperCase() + t.slice(1);
}

function arrumarControles() {
  for (const b of todos("[data-cultura]")) b.setAttribute("aria-pressed", +b.dataset.cultura === estado.cultura);
  for (const b of todos("[data-pincel]")) b.setAttribute("aria-pressed", b.dataset.pincel === pincel);
  for (const e of todos("[data-situacao]")) e.textContent = situacao();
  document.querySelector("[data-curta]").textContent = situacao().replace(/seca da (\d+ª) à (\d+ª) semana/, "seca $1 a $2");
  $("com-seca").setAttribute("aria-pressed", estado.seca !== null);
  $("irrigar").setAttribute("aria-pressed", estado.irrigado);
  for (const [id, valor, texto] of [["solo", estado.solo, `${num(estado.solo, 2)} de 1`], ["adubo", estado.adubo, `${estado.adubo} kg/ha`],
    ["fator", fator, fator === 100 ? "normal" : `${fator}% do normal`]]) {
    const e = $(id);
    e.value = valor;
    e.style.setProperty("--p", `${(100 * (valor - e.min)) / (e.max - e.min)}%`);
    e.setAttribute("aria-valuetext", texto);
    $(`v-${id}`).textContent = texto;
  }
  $("bandeira").setAttribute("aria-valuenow", estado.semana);
  if (estado.seca !== null) $("alca").setAttribute("aria-valuenow", estado.seca + 1);
  document.querySelector("[data-cultura-nome]").textContent = CULTURAS[estado.cultura];
  chuvaPequena();
}

/** A chuva como a rede a recebe: a primeira barra é a semana do plantio. */
function chuvaPequena() {
  const [s, L] = tela("chuva-pequena", 84), chuva = comSeca(estado.chuva, estado.seca).slice(estado.semana - 1), passo = L / 40;
  chuva.forEach((v, k) => svg(s, "rect", { x: k * passo, y: 60 - Math.max(1.5, Math.min(1, v / 100) * 58), width: passo * 0.68, height: Math.max(1.5, Math.min(1, v / 100) * 58), fill: k >= 2 && k < 12 ? COR.agua : "#8f8166" }));
  svg(s, "path", { d: `M${2 * passo} 63v4H${12 * passo - 2}v-4`, fill: "none", stroke: COR.apagado });
  svg(s, "text", { x: 0, y: 82, class: "eixo" }, "de 2 a 11 semanas depois");
}

// ---------- a rede respondeu ----------
function receber(r) {
  if (r.pedido !== pedido) return;
  if (r.tipo === "previa") {
    if (mostrado) alvoNumero = r.atual;
    return acordar();
  }
  if (r.tipo === "secas") {
    const de = semASeca();
    if (!r.completa && secas?.completa && secas.de === de) return; // só a seca andou: a curva completa continua valendo
    secas = { ...r, de };
  } else {
    resposta = Object.assign(r, { cultura: estado.cultura });
    alvoNumero = r.semExemplo ? null : r.atual;
    if (!mostrado && alvoNumero) mostrado = alvoNumero;
    contar(r);
  }
  contarSeca();
  sujo = true;
  acordar();
}

/** A porcentagem sai do número que está na tela, para os dois andarem juntos. */
function escreverVariacao() {
  if (!resposta?.referencia || resposta.cultura !== estado.cultura || alvoNumero === null) return;
  const d = mostrado - resposta.referencia, texto = `${Math.abs(d) < 0.05 ? "Igual à" : `${pct(Math.abs(d) / resposta.referencia)} ${d > 0 ? "acima" : "abaixo"} da`} lavoura típica de ${CULTURAS[estado.cultura]}.`;
  for (const e of todos("[data-variacao]")) if (e.textContent !== texto) e.textContent = texto;
}

function contar(r) {
  const nome = CULTURAS[estado.cultura], agua = Math.round(aguaNaJanela(comSeca(estado.chuva, estado.seca), estado.semana));
  if (r.semExemplo) {
    const texto = `Só ${agua} mm de 2 a 11 semanas depois do plantio, sem irrigação. A base quase não tem lavoura tão seca, então a rede não estima.`;
    $("leitura-mapa").textContent = texto;
    todos("[data-variacao]").forEach((e) => (e.textContent = texto));
    $("t3").textContent = "Seco demais para a rede estimar";
    for (const f of FONTES) $(`parte-${f}`).textContent = "";
    $("anuncio").textContent = texto;
    escreverNumero();
    return;
  }
  const { atual, referencia, partes } = r, erro = dados.culturas[nome].erro_90_painel, n = estado.manchas.length, riscos = estado.linhas.length;
  const faixa = `Em 9 de cada 10 lavouras de ${nome}, o colhido fica a até ${num(Math.ceil(erro * 10) / 10)}\u00a0t/ha do previsto.`;
  const efeito = [];
  if (n) efeito.push(`${n === 1 ? "A falha tira" : `As ${n} falhas tiram`} ${num(Math.max(0, r.semNada - r.semRiscos))}\u00a0t/ha`);
  const muda = r.atual - r.semRiscos, doRisco = Math.abs(muda) < 0.05 ? `não ${riscos === 1 ? "muda" : "mudam"} nada` : `${riscos === 1 ? "muda" : "mudam"} a conta em ${comSinal(muda)}`;
  if (riscos) efeito.push(`${riscos === 1 ? "o risco" : `os ${riscos} riscos`} ${doRisco}`);
  let texto = efeito.length ? `${efeito.join("; ")}. ` : "Nenhuma falha no mapa. ";
  if (riscos && !n) texto = `${riscos === 1 ? "O risco" : `Os ${riscos} riscos`} ${doRisco}${/\d/.test(doRisco) ? "\u00a0t/ha" : ""}. `;
  if (riscos) texto += `Na base, riscos finos não reduzem a colheita${Math.abs(muda) < 0.2 ? ", e a rede quase os ignora" : ""}.`;
  if (n >= MAX_MANCHAS) texto = `${efeito.join("; ")}. Na próxima, a mais antiga se recupera.`;
  $("leitura-mapa").textContent = texto;
  escreverVariacao();
  $("margem").innerHTML = `<b>Quanto ela erra.</b> ${faixa}`;
  $("v-tipico").textContent = num(referencia);
  $("tipico-chao").textContent = `a típica rende ${num(referencia)}`;

  const [maior] = FONTES.map((f) => [f, partes[f]]).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  const quem = { lavoura: estado.irrigado ? "o solo, o adubo e a irrigação" : "o solo e o adubo", chuva: "a chuva", mapa: "o mapa" }[maior[0]];
  $("t3").textContent = Math.abs(maior[1]) < 0.05 ? "Esta lavoura rende como a típica" : `${quem[0].toUpperCase()}${quem.slice(1)} ${maior[1] < 0 ? (maior[0] === "lavoura" ? "tiraram" : "tirou") : (maior[0] === "lavoura" ? "somaram" : "somou")} ${num(Math.abs(maior[1]))}\u00a0t/\u2060ha`;
  for (const f of FONTES) {
    const e = $(`parte-${f}`), v = partes[f];
    e.className = `parte ${v > 0.005 ? "ganha" : v < -0.005 ? "perde" : ""}`;
    e.innerHTML = `${comSinal(v, 2)}<span>t/\u2060ha</span>`;
  }
  $("compensa").hidden = !(estado.irrigado && partes.chuva < -0.1 && partes.lavoura > 0.1);
  clearTimeout(contar.espera); // o leitor de tela só ouve o valor em que a pessoa parou
  contar.espera = setTimeout(() => ($("anuncio").textContent = `Colheita prevista: ${num(atual)} toneladas por hectare. ${situacao()}.`), 700);
}

/** Tudo o que define a curva das secas: ela só não depende de onde a seca está agora. */
const semASeca = () => JSON.stringify({ ...estado, seca: 0 });

function contarSeca() {
  const p = $("leitura-seca"), t = $("t2"), livre = secas;
  if (!livre || livre.de !== semASeca() || !livre.completa) return; // a conta deste talhão ainda não chegou
  if (livre.semSeca === null) return (t.textContent = "Quase não choveu depois do plantio");
  const { pior, semSeca } = livre;
  if (pior.esta < 0.25) {
    t.textContent = estado.irrigado ? "Com irrigação, a seca quase não muda a previsão"
      : aguaNaJanela(estado.chuva, estado.semana) < 200 ? `Na ${estado.semana}ª semana já falta água: outra seca pesa pouco` // a perda já aconteceu
        : `Plantando na ${estado.semana}ª semana, a seca quase não muda a previsão`;
  }
  else if (estado.irrigado) t.textContent = `Com irrigação, a pior seca tira ${num(pior.esta)}\u00a0t/\u2060ha${pior.outra === null || pior.outra < pior.esta + 0.1 ? "" : `, e não ${num(pior.outra)}`}`;
  else t.textContent = `A mesma seca tira ${num(pior.esta)}\u00a0t/\u2060ha ou nada. Depende de quando ela chega`;
  if (estado.seca === null) return (p.textContent = "Ligue a seca em “Mais opções” e arraste pelas semanas.");
  const agora = livre.secas[estado.seca];
  const depois = estado.seca + SECA < estado.semana ? "Acaba antes do plantio." : estado.seca >= estado.semana + 11 ? "A lavoura já passou da hora em que mais precisa de água." : "";
  p.innerHTML = agora == null ? "Com essa seca, sobra água de menos para a rede estimar." : `Arraste a seca para outra época. Da ${estado.seca + 1}ª à ${estado.seca + SECA}ª semana, ela ${semSeca - agora < 0.05 ? "não custa nada" : `custa <b>${num(semSeca - agora)}\u00a0t/\u2060ha</b>`}. ${depois}`;
}

function escreverNumero() {
  escreverVariacao();
  const texto = alvoNumero === null ? "?" : num(mostrado);
  if (texto === escreverNumero.antes || !mostrado) return;
  escreverNumero.antes = texto;
  $("numero-chao").textContent = texto;
  for (const e of todos("[data-previsao]")) e.textContent = texto;
}

// ---------- pincel ----------
const terra = new Terra($("terra"));
const tela0 = terra.canvas;
let pincel = "falha", riscando = null, antesDoToque = null, tocou = false;

const celula = ([x, y]) => [(1 - y) * 8 - 0.5, (x + 1) * 8 - 0.5];
const dentro = (q) => q && Math.max(Math.abs(q[0]), Math.abs(q[1])) < 0.985;

function pintar(q, arrastando, com = pincel) {
  const [i, j] = celula(q).map((v) => limitar(v, 0, LADO - 1));
  if (com === "falha") {
    const longe = estado.manchas.filter(([a, b]) => Math.hypot(a - i, b - j) >= ENTRE_MANCHAS);
    if (arrastando && longe.length < estado.manchas.length) return;
    // um toque ao lado de uma falha traz a falha para o lugar do toque
    mudar({ manchas: [...longe, [i, j]].slice(-MAX_MANCHAS) }); // passou do limite, a mais antiga se recupera
    terra.marcar();
  } else if (com === "cura") {
    const manchas = estado.manchas.filter(([a, b]) => Math.hypot(a - i, b - j) > 2.2), linhas = estado.linhas.filter((l) => distancia(i, j, ...l) > 1.4);
    if (manchas.length !== estado.manchas.length || linhas.length !== estado.linhas.length) {
      mudar({ manchas, linhas });
      terra.marcar();
    }
  } else if (!arrastando) {
    // um toque só também risca, em uma direção nova a cada vez
    riscando = { inicio: [i, j], outras: estado.linhas.slice(1 - MAX_LINHAS) };
    const angulo = 0.5 + 1.1 * estado.linhas.length, di = 5.5 * Math.sin(angulo), dj = 5.5 * Math.cos(angulo);
    mudar({ linhas: [...riscando.outras, [i - di, j - dj, i + di, j + dj]] });
  } else if (riscando) {
    const [a, b] = riscando.inicio;
    if (Math.hypot(i - a, j - b) > 3) mudar({ linhas: [...riscando.outras, [a, b, i, j]] });
  }
}

function moverPincel(q, com = pincel) {
  const p = terra.pincel, onde = dentro(q);
  if (onde) [p.x, p.y] = q;
  p.alvo = onde ? 1 : 0;
  p.raio = com === "risco" ? 0.07 : RAIO;
  p.cor = PINCEIS[com];
  tela0.classList.toggle("pinta", onde);
  acordar();
}

function ligarPincel() {
  const lugar = (e) => { const r = tela0.getBoundingClientRect(); return terra.noChao(e.clientX - r.left, e.clientY - r.top); };
  let pintando = false;
  tela0.addEventListener("pointerdown", (e) => {
    const q = lugar(e);
    if (!dentro(q) || e.button) return;
    tocar();
    antesDoToque = { manchas: estado.manchas, linhas: estado.linhas };
    pintando = true;
    moverPincel(q);
    pintar(q, false);
    if (e.pointerType === "mouse") tela0.setPointerCapture(e.pointerId);
  });
  tela0.addEventListener("pointermove", (e) => {
    const q = lugar(e);
    if (!demonstrando) moverPincel(q);
    if (pintando && dentro(q)) pintar(q, true);
  });
  addEventListener("pointerup", () => { pintando = false; riscando = null; });
  // no celular, um gesto que virou rolagem não pinta nada
  tela0.addEventListener("pointercancel", () => { if (pintando) mudar(antesDoToque); pintando = false; riscando = null; });
  tela0.addEventListener("pointerleave", () => { if (!pintando && !demonstrando) moverPincel(null); });
  tela0.addEventListener("keydown", (e) => {
    const p = terra.pincel, anda = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (anda) moverPincel([limitar(p.x + anda[0] * 0.125, -0.93, 0.93), limitar(p.y + anda[1] * 0.125, -0.93, 0.93)]);
    else if (e.key === "Enter" || e.key === " ") { pintar([p.x, p.y], false); riscando = null; } else return;
    tocar();
    e.preventDefault();
  });
  tela0.addEventListener("focus", () => tela0.matches(":focus-visible") && moverPincel([terra.pincel.x, terra.pincel.y]));
  tela0.addEventListener("blur", () => moverPincel(null));
}

// ---------- primeiros gestos, sozinhos ----------
let demonstrando = false;
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Qualquer toque da pessoa encerra a demonstração. */
function tocar() {
  tocou = true;
  demonstrando = false;
  $("convite").style.opacity = 0;
}

async function demonstrar() {
  while (chegada < 1) await espera(50);
  await espera(250);
  if (tocou || cena() > 0.3) return;
  demonstrando = true;
  const passar = async (com, caminho, alvos, dura) => {
    for (const inicio = performance.now(); demonstrando;) {
      const t = (performance.now() - inicio) / dura;
      if (t >= 1) break;
      if (cena() > 0.3) { demonstrando = false; moverPincel(null); return; } // a pessoa já seguiu adiante
      const s = suave(t) * (caminho.length - 1), k = Math.min(caminho.length - 2, Math.floor(s)), f = s - k;
      const q = [0, 1].map((e) => caminho[k][e] + (caminho[k + 1][e] - caminho[k][e]) * f);
      moverPincel(q, com);
      if (alvos.length && Math.hypot(q[0] - alvos[0][0], q[1] - alvos[0][1]) < 0.07) pintar(alvos.shift(), true, com);
      await espera(16);
    }
  };
  // abre três falhas e depois recupera duas: a previsão desce e volta
  const [a, b, c] = [[0.62, 0.55], [-0.45, -0.2], [0.02, -0.66]];
  await passar("falha", [[0.9, 0.9], a, [0.1, 0.12], b, c], [a, b, c], 3400);
  await espera(900);
  await passar("cura", [c, [-0.3, -0.5], b, [-0.8, 0.1]], [c, b], 1700);
  if (demonstrando) { demonstrando = false; moverPincel(null); }
}

/** Na segunda cena, a seca atravessa a estação uma vez e para na pior semana. */
let varreu = false, varrendo = false, descobertas = new Set();
const piorSeca = () => secas.secas.reduce((m, v, k, l) => (v !== null && (l[m] === null || v < l[m]) ? k : m), 0);
async function varrer() {
  varreu = varrendo = true;
  if (estado.seca === null) {
    for (let k = 0; k <= 30 && varrendo; k++) {
      while (varrendo && !(secas?.completa && secas.pedido === pedido) && k === 0) await espera(60);
      if (!varrendo) break;
      moverSeca(k);
      await espera(70);
    }
    if (varrendo && secas?.semSeca) {
      const pior = piorSeca();
      for (let k = 30; k >= pior && varrendo; k--) { moverSeca(k); await espera(45); }
    }
  }
  varrendo = false;
  sujo = true;
  acordar();
}
const pararVarredura = () => { varrendo = false; varreu = sujo = true; };
async function pararComSeca() {
  varreu = true;
  while (!secas?.completa) await espera(50);
  if (estado.seca === null) mudar({ seca: piorSeca() });
}

function moverSeca(inicio) {
  descobertas.add(inicio + 2);
  if (inicio !== estado.seca) mudar({ seca: inicio });
}

// ---------- estação ----------
const estacao = new Estacao($("tempo"), $("alca"), $("bandeira"));
function ligarEstacao() {
  let pega = null, folga = 0;
  const seguir = (e) => {
    if (!pega) return;
    const s = estacao.semanaEm(e.clientX);
    if (pega === "seca") moverSeca(Math.round(limitar(s - folga, 0, 40 - SECA)));
    else { const semana = Math.round(limitar(s - folga, 0, 19)) + 1; if (semana !== estado.semana) mudar({ semana }); }
  };
  const pegar = (quem, e) => {
    pararVarredura();
    pega = quem;
    const s = estacao.semanaEm(e.clientX);
    folga = quem === "seca" ? s - estado.seca : s - (estado.semana - 1);
  };
  $("alca").addEventListener("pointerdown", (e) => pegar("seca", e));
  $("bandeira").addEventListener("pointerdown", (e) => pegar("plantio", e));
  $("faixa").addEventListener("pointerdown", (e) => { // tocar na faixa leva a seca até ali
    if (e.target !== $("tempo")) return;
    pararVarredura();
    const s = estacao.semanaEm(e.clientX);
    if (s < 0) return;
    moverSeca(Math.round(limitar(s - SECA / 2, 0, 40 - SECA)));
    pegar("seca", e);
  });
  addEventListener("pointermove", seguir);
  for (const fim of ["pointerup", "pointercancel"]) addEventListener(fim, () => (pega = null));
  const teclas = (id, campo, min, max) => $(id).addEventListener("keydown", (e) => {
    const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -5, PageUp: 5 }[e.key];
    if (!d) return;
    e.preventDefault();
    pararVarredura();
    const v = limitar(estado[campo] + d, min, max);
    if (campo === "seca") moverSeca(v); else mudar({ semana: v });
  });
  teclas("alca", "seca", 0, 40 - SECA);
  teclas("bandeira", "semana", 1, 20);
  $("com-seca").addEventListener("click", () => { pararVarredura(); mudar({ seca: estado.seca === null ? estado.semana + 3 : null }); });
  $("irrigar").addEventListener("click", () => { pararVarredura(); mudar({ irrigado: !estado.irrigado }); });
  $("fator").addEventListener("input", (e) => { pararVarredura(); fator = +e.target.value; mudar({ chuva: chuvaTipica(estado.regiao).map((v) => (v * fator) / 100) }); });
}

// ---------- câmera ----------
const LONGE = { x: -1, y: -8.4, alt: 2.1, inclina: 0.27, rumo: -0.35, foco: 1.05, sx: 0, sy: 0 };
let chegada = 0;
const cenas = todos(".cena"), campos = todos("[data-campo]"), estreita = () => innerWidth <= 900 && !matchMedia("(orientation:landscape) and (max-height:499px)").matches;

/** Em que cena a pessoa está, de 0 a 2, com frações durante a travessia. */
function cena() {
  const y = scrollY, h = innerHeight;
  const chega = cenas.map((c) => c.offsetTop - $("voo").offsetTop), sai = cenas.map((c, k) => Math.max(chega[k], chega[k] + c.offsetHeight - h));
  for (let k = 0; k < cenas.length - 1; k++) {
    if (y <= sai[k]) return k;
    if (y < chega[k + 1]) return k + (y - sai[k]) / (chega[k + 1] - sai[k]);
  }
  return cenas.length - 1;
}

/** Para onde a câmera olharia se a cena k estivesse sozinha. O talhão fica onde a página reservou lugar para ele. */
function vista(k) {
  const r = campos[k].getBoundingClientRect(), topo = $("terra")?.getBoundingClientRect().top ?? 0, meio = [r.left + r.width / 2, r.top - topo + r.height / 2];
  if (k === 0) return estreita()
    ? { inclina: 0.86, rumo: -0.2, dist: 4.2, tamanho: r.width * 0.80, cx: meio[0] + r.width * 0.05, cy: meio[1] - r.height * 0.14 }
    : { inclina: 0.63, rumo: -0.33, dist: 3.9, tamanho: Math.min(r.width * 0.70, r.height * 0.86), cx: meio[0], cy: meio[1] - r.height * 0.115 };
  if (k === 1) return { inclina: 1.02, rumo: 0.22, dist: 4.6, tamanho: Math.min(r.width * 0.86, r.height * 0.92), cx: meio[0], cy: meio[1] - r.height * 0.05 };
  return { inclina: Math.PI / 2, rumo: 0, dist: 7, tamanho: Math.min(r.width, r.height), cx: meio[0], cy: meio[1] };
}

function apontar(s) {
  const k = Math.min(1, Math.floor(s)), f = suave(s - k), a = vista(k), b = vista(k + 1), v = {};
  for (const c in a) v[c] = a[c] + (b[c] - a[c]) * f;
  terra.mirar(v);
  if (chegada < 1) { // a página abre no horizonte e desce até o talhão
    const c = terra.camera, q = suave(chegada);
    for (const k in LONGE) c[k] = k === "alt" ? LONGE.alt ** (1 - q) * c.alt ** q : LONGE[k] + (c[k] - LONGE[k]) * q;
  }
  const chove = Math.max(0, 1 - Math.abs(s - 1) * 2.2), agua = comSeca(estado.chuva, estado.seca).reduce((x, y) => x + y, 0) / 1250;
  Object.assign(terra.clima, { foco: s <= 1 ? 0.8 * suave(s) : 0.8 + 0.2 * f, pixels: suave((s - 1.35) / 0.6), chuva: chove * limitar(agua, 0.15, 1) * 0.8 });
  const chao = $("no-chao"), some = 1 - suave(estreita() ? s * 8 : (s - 0.12) * 3);
  chao.style.opacity = some;
  chao.style.visibility = some > 0.01 ? "" : "hidden";
  if (some > 0.01) {
    const m = estreita() ? [[-0.78, -1.19], 0.00142] : [[-0.80, -1.17], 0.00172];
    chao.style.transform = `matrix3d(${terra.matriz(...m).map((x) => x.toFixed(5)).join()})`;
  }
  $("veu").style.opacity = 1 - suave(s * 1.6);
  // no caminho entre duas cenas o talhão se apaga, para não atropelar os textos que passam por cima
  const meio = f * (1 - f) * 4;
  tela0.style.opacity = 1 - (k === 1 ? suave((s - k) / 0.3) * (1 - suave((s - k - 0.93) / 0.07)) : (estreita() ? 0.7 : 0.35) * suave(meio * 1.5));
  const c = terra.naTela(-0.1, -0.35);
  $("convite").style.transform = `translate(${c[0]}px, ${c[1]}px) translate(-50%, -50%)`;
  if (chegada === 1 && !tocou && s < 0.01) $("convite").style.opacity = 1;
  if (s >= 0.01) $("convite").style.opacity = 0;
  $("placar").classList.toggle("ligado", s > 0.6);
}

// ---------- quadro a quadro ----------
const rio = new Rio($("rio")), canteiros = Object.fromEntries(FONTES.map((f) => [f, new Canteiro($(`canteiro-${f}`))]));
let antes = 0, tempo = 0, rodando = false, lentos = 0, visivel = true, sujo = true;
const perto = (e) => { const r = e.getBoundingClientRect(); return r.bottom > -40 && r.top < innerHeight + 40; };

function quadro(agora) {
  const dt = Math.min(0.05, (agora - antes) / 1000 || 0.016), parado = semMovimento.matches;
  // se a máquina não acompanha, o terreno perde nitidez antes de perder fluidez
  lentos = agora - antes > 27 ? lentos + 1 : Math.max(0, lentos - 0.5);
  if (lentos > 24 && terra.gl && terra.nitidez > 0.65) { terra.nitidez *= 0.85; terra.medir(); lentos = 0; }
  antes = agora;
  if (!parado) tempo += dt;
  const rapido = parado ? 1 : dt;
  let mexendo = false;
  if (alvoNumero !== null) {
    const d = alvoNumero - mostrado;
    mostrado = Math.abs(d) < 0.004 ? alvoNumero : mostrado + d * (1 - Math.exp(-rapido * 12));
    mexendo ||= d !== 0;
  }
  escreverNumero();
  const s = cena();
  chegada = parado ? 1 : Math.min(1, chegada + dt / (tocou || s > 0.02 ? 0.5 : 2.7)); // qualquer gesto apressa a chegada
  const p = terra.pincel, pv = terra.clima;
  p.forca += ((p.alvo ?? 0) - p.forca) * (1 - Math.exp(-rapido * 12));
  pv.pivo += ((estado.irrigado ? 1 : 0) - pv.pivo) * (1 - Math.exp(-rapido * 4));
  mexendo ||= Math.abs((p.alvo ?? 0) - p.forca) > 0.01 || Math.abs((estado.irrigado ? 1 : 0) - pv.pivo) > 0.01;
  if (visivel) {
    apontar(s);
    mexendo = terra.desenhar(tempo, rapido) || mexendo;
    if (perto($("tempo"))) {
      if (s > 0.86 && !varreu) parado ? pararComSeca() : varrer();
      if (sujo || varrendo) {
        if (secas) Object.assign(secas, { velha: secas.de !== semASeca(), agora: alvoNumero });
        sujo = estacao.desenhar(estado, secas, rapido, (k) => (!varrendo && varreu) || descobertas.has(k));
        mexendo ||= sujo;
      }
    }
    if (perto($("rio"))) {
      const topo = $("rio").getBoundingClientRect().top;
      mexendo = rio.desenhar(resposta, todos(".canteiro").map((c) => { const r = c.getBoundingClientRect(); return r.top - topo + r.height * 0.5; }), tempo, rapido, canteiros) || mexendo;
      for (const f of FONTES) mexendo = canteiros[f].desenhar(resposta?.sinais[f], rapido) || mexendo;
    }
  }
  rodando = visivel && (!parado || mexendo);
  if (rodando) requestAnimationFrame(quadro);
}
function acordar() {
  if (rodando || !visivel) return;
  rodando = true;
  requestAnimationFrame((t) => { antes = t - 16; quadro(t); });
}

// ---------- início ----------
/** Usa um trabalhador do navegador; se não houver, faz a mesma conta aqui, em pedaços. */
async function contratar(descricao, pesos, minimo) {
  try {
    const w = new Worker("pensar.js", { type: "module" });
    w.postMessage({ descricao, pesos, minimo });
    w.onmessage = (e) => receber(e.data);
    return (n, talhao) => w.postMessage({ pedido: n, talhao });
  } catch {
    const { Pensador } = await import("./pensar.js"), p = new Pensador(descricao, pesos, minimo, receber);
    return (n, talhao) => setTimeout(() => n === pedido && p.pensar(n, talhao));
  }
}

async function iniciar() {
  ligarPincel();
  ligarEstacao();
  for (const b of todos("[data-cultura]")) b.addEventListener("click", () => { tocar(); mudar({ cultura: +b.dataset.cultura }); });
  for (const b of todos("[data-pincel]")) b.addEventListener("click", () => { tocar(); pincel = b.dataset.pincel; arrumarControles(); });
  for (const id of ["solo", "adubo"]) $(id).addEventListener("input", (e) => mudar({ [id]: +e.target.value }));
  for (const b of todos("[data-recomecar]")) b.addEventListener("click", () => { fator = 100; mudar(inicial(estado.cultura)); });
  addEventListener("scroll", acordar, { passive: true });
  new IntersectionObserver(([e]) => { visivel = e.isIntersecting; acordar(); }).observe($("voo"));
  terra.mapa = desenharMapa(estado.solo, estado.manchas, []);
  terra.liso = terra.mapa.slice();
  mudar({});

  const [descricao, pesos, numeros] = await Promise.all([
    fetch("modelo.json").then((r) => r.json()), fetch("modelo.bin").then((r) => r.arrayBuffer()), fetch("resultados.json").then((r) => r.json())]);
  dados = numeros;
  const rede = dados.modelos.find((m) => m.id === "rede_completa");
  document.querySelector("[data-n=erro]").textContent = num(rede.rmse, 2);
  document.querySelector("[data-n=reducao]").textContent = pct(dados.comparacoes.rede_x_lightgbm.reducao);
  mostrarProvas(dados);
  let largura = innerWidth;
  addEventListener("resize", () => { sujo = true; terra.medir(); arrumarControles(); if (innerWidth !== largura) { largura = innerWidth; mostrarProvas(dados); } acordar(); });
  enviar = await contratar(descricao, pesos, dados.chuva_comum[0]);
  mudar({});
  if (!semMovimento.matches) demonstrar();
}

iniciar().catch((erro) => {
  console.error(erro);
  $("falha").hidden = false;
});
