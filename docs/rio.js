// O caminho até a previsão: um rio de grãos cuja largura é a colheita, em t/ha. Ele nasce no talhão típico;
// cada fonte soma (entra pela esquerda) ou tira (sai pela direita) a parte dela, na proporção exata.
import { COR, escrever, num, preparar, sorteio } from "./desenho.js";

export const FONTES = ["lavoura", "chuva", "mapa"];
const GRAOS = 1500, CURVA = 22, NOMES = { lavoura: "lavoura", chuva: "chuva", mapa: "mapa" };

export class Rio {
  constructor(canvas) {
    this.canvas = canvas;
    this.v = { inicio: 0, lavoura: 0, chuva: 0, mapa: 0 };
    const r = sorteio(31);
    this.graos = Array.from({ length: GRAOS }, () => ({ u: r(), fase: r(), giro: r() * 3.14, luz: r(), ritmo: 0.9 + 0.2 * r() }));
  }

  /** `linhas`: altura, no canvas, em que cada fonte encontra o rio. */
  desenhar(resposta, linhas, tempo, dt, canteiros) {
    const [ctx, L, A] = preparar(this.canvas), passo = 1 - Math.exp(-dt * 6);
    let mexendo = false;
    const alvos = resposta && !resposta.semExemplo ? { inicio: resposta.referencia, ...resposta.partes } : { inicio: 0, lavoura: 0, chuva: 0, mapa: 0 };
    for (const k in this.v) {
      const d = alvos[k] - this.v[k];
      if (Math.abs(d) < 0.003) this.v[k] = alvos[k];
      else { this.v[k] += d * passo; mexendo = true; }
    }
    if (this.v.inicio < 0.05) return mexendo;
    const largo = L > 300, escala = Math.min(L * (largo ? 0.5 : 0.62), 400) / 8.6, margem = largo ? L * 0.13 : 0; // margem: onde as raízes de cada canteiro se juntam
    const ganhos = FONTES.reduce((soma, f) => soma + Math.max(0, this.v[f]), 0);
    const eixo = largo ? Math.max(L * 0.49, margem + CURVA + 12 + (this.v.inicio / 2 + ganhos) * escala) : L * 0.42;
    // faixa ocupada pelo rio em cada trecho, em t/ha medidas a partir da margem esquerda de nascença
    let a = -this.v.inicio / 2, b = this.v.inicio / 2;
    const trechos = [{ y: 0, a, b }], entradas = [], saidas = [];
    FONTES.forEach((nome, k) => {
      const v = this.v[nome], y = linhas[k];
      if (v >= 0) { entradas.push({ nome, y: y + CURVA + (v * escala) / 2, a: a - v, b: a, v }); a -= v; } else { saidas.push({ nome, y: y - CURVA + (v * escala) / 2, a: b + v, b, v }); b += v; }
      trechos.push({ y: v >= 0 ? y + CURVA + (v * escala) / 2 : y - CURVA + (v * escala) / 2, a, b });
    });
    const X = (t) => eixo + t * escala, fim = A;

    // corpo do rio
    const corpo = ctx.createLinearGradient(0, 0, 0, fim);
    corpo.addColorStop(0, "#80591f");
    corpo.addColorStop(1, "#a87829");
    ctx.fillStyle = corpo;
    ctx.beginPath();
    ctx.moveTo(X(trechos[0].a), 0);
    trechos.slice(1).forEach((t, k) => { ctx.lineTo(X(trechos[k].a), t.y); ctx.lineTo(X(t.a), t.y); });
    ctx.lineTo(X(a), fim);
    ctx.lineTo(X(b), fim);
    for (let k = trechos.length - 1; k > 0; k--) { ctx.lineTo(X(trechos[k].b), trechos[k].y); ctx.lineTo(X(trechos[k - 1].b), trechos[k].y); }
    ctx.lineTo(X(trechos[0].b), 0);
    ctx.fill();
    const vivas = entradas.filter((e) => e.v > 0.01), perdas = saidas.filter((f) => f.v < -0.01);
    if (largo) FONTES.forEach((f, k) => raizes(ctx, linhas[k], vivas.find((e) => e.nome === f), X(trechos[k + 1].a), margem, canteiros[f], tempo, this.graos));
    for (const e of vivas) braco(ctx, X(e.a), X(e.b), e.y, margem, "#7d9440");
    for (const f of perdas) braco(ctx, X(f.a), X(f.b), f.y, L, "#b0532c");

    // grãos: a posição de cada um na largura decide o destino dele
    const total = this.v.inicio + vivas.reduce((soma, e) => soma + e.v, 0), raio = Math.max(1.5, Math.min(2.7, L / 200));
    const quantos = Math.round(Math.min(GRAOS, (total * escala * fim) / 80)), anda = tempo * 46;
    for (let g = 0; g < quantos; g++) {
      const { u, fase, giro, luz, ritmo } = this.graos[g];
      let t = u * total - this.v.inicio / 2, x, y, some = 1, cor = luz > 0.6 ? "#fbe3a0" : luz > 0.25 ? COR.trigo : "#cc9a41";
      const adiante = (percurso) => (fase * percurso + anda * ritmo) % percurso;
      let vinda = null, resto = t - this.v.inicio / 2;
      for (const e of vivas) if (!vinda && resto > 0) { if (resto <= e.v) vinda = e; else resto -= e.v; }
      if (vinda) {
        t = vinda.a + resto;
        const r = CURVA + X(t) - X(vinda.a), cx = X(vinda.a) - CURVA, arco = (r * Math.PI) / 2, d = margem + adiante(cx - margem + arco + fim - vinda.y);
        if (d < cx) [x, y] = [d, vinda.y - r];
        else if (d < cx + arco) { const q = (d - cx) / r; [x, y] = [cx + r * Math.sin(q), vinda.y - r * Math.cos(q)]; } else [x, y] = [X(t), vinda.y + d - cx - arco];
        if (d < cx + arco) cor = luz > 0.5 ? "#dde69a" : COR.folha;
      } else {
        const perda = perdas.find((f) => t > f.a);
        x = X(t);
        if (!perda) y = adiante(fim);
        else {
          const r = CURVA + X(perda.b) - x, cx = X(perda.b) + CURVA, arco = (r * Math.PI) / 2, d = adiante(perda.y + arco + L - cx);
          if (d < perda.y) y = d;
          else {
            const q = (d - perda.y) / r;
            [x, y] = d < perda.y + arco ? [cx - r * Math.cos(q), perda.y + r * Math.sin(q)] : [cx + d - perda.y - arco, perda.y + r];
            some = 1 - Math.max(0, (x - cx) / (L - cx));
            cor = luz > 0.5 ? COR.barro : COR.argila;
          }
        }
      }
      ctx.globalAlpha = some;
      ctx.fillStyle = cor;
      ctx.beginPath();
      ctx.ellipse(x, y, raio * 1.6, raio * 0.85, giro, 0, 6.3);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (largo) {
      const rotulo = (texto, nome, x, y, cor, sai) => {
        const w = escrever(ctx, texto, x, y, { cor, tamanho: 34, peso: 700, fonte: "Adventor" });
        if (sai && y < 60) escrever(ctx, nome, x + w + 10, y, { tamanho: 16 });
        else if (y >= 60) escrever(ctx, nome, x + 2, y - 36, { tamanho: 16 });
      };
      for (const e of vivas) rotulo(`+${num(e.v, 2)}`, NOMES[e.nome], Math.min(margem + 4, X(trechos[0].a) - (e.y - CURVA - e.v * escala < 72 ? 84 : 104)), e.y - CURVA - e.v * escala - 12, "#c3d676");
      for (const f of perdas) {
        const x = X(f.b) + CURVA + 14, y = f.y + CURVA - 12, grossura = -f.v * escala;
        if (grossura < 48) rotulo(`−${num(-f.v, 2)}`, NOMES[f.nome], x, y, COR.barro, true);
        else { // braço largo: o rótulo vai dentro dele, contornado para os grãos não atrapalharem
          const meio = f.y + CURVA + grossura / 2 + 12, dentro = Math.min(x + 8, L - 168), texto = `−${num(-f.v, 2)}`;
          Object.assign(ctx, { lineWidth: 9, lineJoin: "round", strokeStyle: "#6d2f17", textAlign: "left", font: "700 34px Adventor, sans-serif" });
          ctx.strokeText(texto, dentro, meio);
          const w = escrever(ctx, texto, dentro, meio, { tamanho: 34, peso: 700, fonte: "Adventor" });
          ctx.font = "700 16px Lato, sans-serif";
          ctx.strokeText(NOMES[f.nome], dentro + w + 10, meio);
          escrever(ctx, NOMES[f.nome], dentro + w + 10, meio, { tamanho: 16, peso: 700 });
        }
      }
    }
    return mexendo;
  }
}

/** Raízes: as oito linhas do canteiro se juntam e chegam ao rio. Quando os sinais mudam, a mudança corre por elas. */
function raizes(ctx, y, entrada, rio, margem, canteiro, tempo, graos) {
  const alto = canteiro.canvas.clientHeight, chegaX = entrada ? margem : rio, chegaY = entrada ? entrada.y - CURVA : y;
  for (let k = 0; k < 8; k++) {
    const y0 = y + ((k + 0.5) / 8 - 0.5) * alto, y1 = chegaY + (entrada ? -((k + 0.5) / 8) * Math.max(4, entrada.v * 40) : (k - 3.5) * 1.6), meio = margem * 0.75;
    const ponto = (t) => { const q = 1 - t; return [3 * q * t * t * meio + 3 * q * q * t * meio + t ** 3 * margem, y0 * (q ** 3 + 3 * q * q * t) + y1 * (3 * q * t * t + t ** 3)]; };
    ctx.strokeStyle = "rgba(211,191,153,.42)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, y0);
    ctx.bezierCurveTo(meio, y0, meio, y1, margem, y1);
    if (chegaX > margem) ctx.lineTo(chegaX, y1);
    ctx.stroke();
    const forca = Math.min(1, canteiro.agito * 1.6);
    for (let g = 0; g < 4 && forca > 0.03; g++) {
      const t = (graos[k * 4 + g].fase + tempo * 0.9) % 1, [x, yy] = t < 0.5 || chegaX <= margem ? ponto(Math.min(1, chegaX > margem ? t * 2 : t)) : [margem + (chegaX - margem) * (t * 2 - 1), y1];
      ctx.fillStyle = `rgba(255,236,176,${forca})`;
      ctx.beginPath();
      ctx.arc(x, yy, 2.8, 0, 6.3);
      ctx.fill();
    }
  }
  ctx.lineWidth = 1;
}

/** Afluente (vem da esquerda, até a borda) ou desvio (vai para a direita): mesma espessura do começo ao fim. */
function braco(ctx, x0, x1, y, borda, cor) {
  const w = x1 - x0, chega = borda < x0, cx = chega ? x0 - CURVA : x1 + CURVA;
  const tom = ctx.createLinearGradient(cx, 0, borda, 0);
  tom.addColorStop(0, cor);
  tom.addColorStop(1, chega ? cor : `${cor}00`);
  ctx.fillStyle = tom;
  ctx.beginPath();
  if (chega) {
    ctx.moveTo(borda, y - CURVA - w);
    ctx.lineTo(cx, y - CURVA - w);
    ctx.arc(cx, y, CURVA + w, -Math.PI / 2, 0);
    ctx.lineTo(x0, y);
    ctx.arc(cx, y, CURVA, 0, -Math.PI / 2, true);
    ctx.lineTo(borda, y - CURVA);
  } else {
    ctx.moveTo(x0, y);
    ctx.arc(cx, y, CURVA + w, Math.PI, Math.PI / 2, true);
    ctx.lineTo(borda, y + CURVA + w);
    ctx.lineTo(borda, y + CURVA);
    ctx.lineTo(cx, y + CURVA);
    ctx.arc(cx, y, CURVA, Math.PI / 2, Math.PI);
  }
  ctx.fill();
}

/** Os 64 sinais de uma fonte, como sementes em um canteiro: o tamanho é a força, a cor é o lado. */
export class Canteiro {
  constructor(canvas) {
    this.canvas = canvas;
    this.v = new Float32Array(64);
    this.agito = 0; // quanto os sinais estão mudando agora
  }

  desenhar(valores, dt) {
    if (!valores) return false;
    const [ctx, L] = preparar(this.canvas), passo = 1 - Math.exp(-dt * 9), lado = L / 8;
    let mexendo = false, soma = 0;
    for (let k = 0; k < 64; k++) {
      const d = valores[k] - this.v[k];
      if (Math.abs(d) < 0.01) this.v[k] = valores[k];
      else { this.v[k] += d * passo; mexendo = true; }
      soma += Math.abs(d) / 64;
      const cx = ((k % 8) + 0.5) * lado, cy = (Math.floor(k / 8) + 0.5) * lado, forca = Math.min(1, Math.abs(this.v[k]) / 1.6);
      ctx.fillStyle = COR.torrao;
      ctx.beginPath();
      ctx.arc(cx, cy, lado * 0.44, 0, 6.3);
      ctx.fill();
      ctx.fillStyle = this.v[k] > 0 ? COR.trigo : COR.argila;
      ctx.beginPath();
      ctx.arc(cx, cy, lado * (0.05 + 0.37 * Math.sqrt(forca)), 0, 6.3);
      ctx.fill();
    }
    this.agito += (Math.min(1, soma * 3) - this.agito) * (soma > this.agito ? 1 : 1 - Math.exp(-dt * 1.6));
    return mexendo;
  }
}
