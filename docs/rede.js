// A rede neural do projeto rodando no navegador, sem biblioteca externa.
// Repete as contas de RedeSafra (rede.py) com os pesos exportados por exportar_modelo.py.

export const SEMANAS = 40;
export const LADO = 16;
export const CULTURAS = ["milho", "soja", "trigo"];
const OCULTO = 64;

// float16 -> float32: os pesos são gravados com metade da precisão para a página abrir rápido
function lerMeios(buffer) {
  const meios = new Uint16Array(buffer);
  const saida = new Float32Array(meios.length);
  for (let i = 0; i < meios.length; i++) {
    const h = meios[i], sinal = h >> 15 ? -1 : 1, expoente = (h >> 10) & 31, fracao = h & 1023;
    saida[i] = sinal * (expoente ? 2 ** (expoente - 15) * (1 + fracao / 1024) : 2 ** -14 * (fracao / 1024));
  }
  return saida;
}

// erro da aproximação menor que 2e-7 (Abramowitz e Stegun, 7.1.26)
function erf(x) {
  const a = Math.abs(x), t = 1 / (1 + 0.3275911 * a);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return x < 0 ? -y : y;
}
const gelu = (v) => {
  for (let i = 0; i < v.length; i++) v[i] *= 0.5 * (1 + erf(v[i] * Math.SQRT1_2));
  return v;
};
const sigmoide = (x) => 1 / (1 + Math.exp(-x));

/** y = pesos * x + viés. As quatro somas em paralelo deixam o navegador bem mais rápido do que uma só. */
function multiplicar(pesos, x, vies, y) {
  const E = x.length, resto = E & 3;
  for (let i = 0, k = 0; i < y.length; i++) {
    let s0 = vies[i], s1 = 0, s2 = 0, s3 = 0, j = 0;
    for (; j < resto; j++, k++) s0 += pesos[k] * x[j];
    for (; j < E; j += 4, k += 4) {
      s0 += pesos[k] * x[j];
      s1 += pesos[k + 1] * x[j + 1];
      s2 += pesos[k + 2] * x[j + 2];
      s3 += pesos[k + 3] * x[j + 3];
    }
    y[i] = s0 + s1 + s2 + s3;
  }
}

export class Rede {
  constructor(descricao, buffer) {
    const todos = lerMeios(buffer);
    this.escala = descricao.escala;
    this.p = {};
    for (const { nome, forma, inicio } of descricao.tensores) {
      this.p[nome] = todos.subarray(inicio, inicio + forma.reduce((a, b) => a * b, 1));
    }
  }

  linear(nome, x) {
    const w = this.p[`${nome}.weight`], b = this.p[`${nome}.bias`], saida = new Float32Array(b.length);
    for (let i = 0, k = 0; i < b.length; i++) {
      let s = b[i];
      for (let j = 0; j < x.length; j++) s += w[k++] * x[j];
      saida[i] = s;
    }
    return saida;
  }

  cultura(indice) {
    return this.p["cultura.weight"].subarray(8 * indice, 8 * indice + 8);
  }

  // ---------- ramo 1: tabela ----------
  resumoTabela({ cultura, regiao, solo, area, adubo, semana, irrigado }) {
    const { tabela_media: m, tabela_desvio: d } = this.escala;
    const numeros = [solo, Math.log1p(area), adubo, semana, irrigado ? 1 : 0].map((v, i) => (v - m[i]) / d[i]);
    const x = [...numeros, ...this.cultura(cultura), ...this.p["regiao.weight"].subarray(8 * regiao, 8 * regiao + 8)];
    return gelu(this.linear("tabela.2", gelu(this.linear("tabela.0", x))));
  }

  // ---------- ramo 2: chuva, contada a partir da semana do plantio ----------
  gru(camada, x, volta) {
    const sufixo = `l${camada}${volta ? "_reverse" : ""}`, H = OCULTO, E = x[0].length;
    const wi = this.p[`gru.weight_ih_${sufixo}`], wh = this.p[`gru.weight_hh_${sufixo}`];
    const bi = this.p[`gru.bias_ih_${sufixo}`], bh = this.p[`gru.bias_hh_${sufixo}`];
    const saida = new Array(x.length);
    let h = new Float32Array(H);
    for (let passo = 0; passo < x.length; passo++) {
      const t = volta ? x.length - 1 - passo : passo, xt = x[t], novo = new Float32Array(H);
      const a = new Float64Array(3 * H), r = new Float64Array(3 * H);
      multiplicar(wi, xt, bi, a);
      multiplicar(wh, h, bh, r);
      for (let i = 0; i < H; i++) {
        const reinicio = sigmoide(a[i] + r[i]), atualiza = sigmoide(a[H + i] + r[H + i]);
        novo[i] = (1 - atualiza) * Math.tanh(a[2 * H + i] + reinicio * r[2 * H + i]) + atualiza * h[i];
      }
      saida[t] = h = novo;
    }
    return saida;
  }

  resumoChuva(chuva, semana, cultura) {
    const { chuva_media: m, chuva_desvio: d } = this.escala, n = SEMANAS - (semana - 1);
    let x = Array.from({ length: SEMANAS }, (_, t) =>
      [t < n ? (chuva[semana - 1 + t] - m) / d : 0, t < n ? 1 : 0, ...this.cultura(cultura)]).map((v) => Float32Array.from(v));
    for (let camada = 0; camada < 2; camada++) {
      const ida = this.gru(camada, x, false), volta = this.gru(camada, x, true);
      x = ida.map((v, t) => Float32Array.from([...v, ...volta[t]]));
    }
    const media = new Float32Array(2 * OCULTO);
    for (let t = 0; t < n; t++) for (let i = 0; i < media.length; i++) media[i] += x[t][i] / n;
    return this.linear("chuva", [...media, ...x[0]]);
  }

  // ---------- ramo 3: mapa ----------
  conv(nome, x, entrada, lado) {
    const w = this.p[`${nome}.weight`], b = this.p[`${nome}.bias`], saida = b.length, area = lado * lado;
    const L = lado + 2, borda = new Float32Array(entrada * L * L), y = new Float32Array(saida * area);
    for (let e = 0; e < entrada; e++) for (let i = 0; i < lado; i++) {
      borda.set(x.subarray(e * area + i * lado, e * area + (i + 1) * lado), e * L * L + (i + 1) * L + 1);
    }
    for (let o = 0, k = 0; o < saida; o++) {
      y.fill(b[o], o * area, (o + 1) * area);
      for (let e = 0; e < entrada; e++, k += 9) {
        const w0 = w[k], w1 = w[k + 1], w2 = w[k + 2], w3 = w[k + 3], w4 = w[k + 4];
        const w5 = w[k + 5], w6 = w[k + 6], w7 = w[k + 7], w8 = w[k + 8];
        for (let i = 0, alvo = o * area; i < lado; i++) {
          let c = e * L * L + i * L;
          for (let j = 0; j < lado; j++, alvo++, c++) {
            y[alvo] += w0 * borda[c] + w1 * borda[c + 1] + w2 * borda[c + 2]
              + w3 * borda[c + L] + w4 * borda[c + L + 1] + w5 * borda[c + L + 2]
              + w6 * borda[c + 2 * L] + w7 * borda[c + 2 * L + 1] + w8 * borda[c + 2 * L + 2];
          }
        }
      }
    }
    return y;
  }

  resumoMapaOrientado(mapa) {
    let x = canais(mapa, this.escala), entrada = 3, lado = LADO;
    for (const [bloco, saida] of [[0, 32], [2, 64], [4, 128]]) {
      if (bloco) [x, lado] = [reduzir(x, entrada, lado), lado / 2];
      x = gelu(this.conv(`cnn.${bloco}.0`, x, entrada, lado));
      x = gelu(this.conv(`cnn.${bloco}.3`, x, saida, lado));
      entrada = saida;
    }
    const area = lado * lado, resumo = new Float32Array(2 * entrada);
    for (let c = 0; c < entrada; c++) {
      const parte = x.subarray(c * area, (c + 1) * area);
      resumo[c] = parte.reduce((a, b) => a + b, 0) / area;
      resumo[entrada + c] = Math.max(...parte);
    }
    return this.linear("mapa", resumo);
  }

  // o mesmo mapa girado e espelhado, porque a produção não depende de que lado se olha o talhão
  resumoMapa(mapa) {
    return orientacoes(mapa).map((m) => this.resumoMapaOrientado(m));
  }

  // ---------- junção das três fontes ----------
  juntar(cultura, tabela, chuva, mapas) {
    const soma = mapas.reduce((total, mapa) => {
      const x = [...tabela, ...chuva, ...mapa, ...this.cultura(cultura)];
      return total + this.linear("final.5", gelu(this.linear("final.3", gelu(this.linear("final.0", x)))))[0];
    }, 0);
    return Math.max(soma / mapas.length, 0.1);
  }

  prever(t) {
    return this.juntar(t.cultura, this.resumoTabela(t), this.resumoChuva(t.chuva, t.semana, t.cultura), this.resumoMapa(t.mapa));
  }
}

function deslizar(x, k, operacao) {
  const antes = k >> 1, limite = (v) => Math.min(LADO - 1, Math.max(0, v)), y = new Float32Array(LADO * LADO);
  for (let i = 0; i < LADO; i++) for (let j = 0; j < LADO; j++) {
    let v = x[limite(i - antes) * LADO + limite(j - antes)];
    for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) {
      v = operacao(v, x[limite(i - antes + a) * LADO + limite(j - antes + b)]);
    }
    y[i * LADO + j] = v;
  }
  return y;
}

// mapa original, falhas em relação ao entorno e só as falhas compactas
function canais(mapa, { pixel_media, pixel_desvio }) {
  const area = LADO * LADO, x = new Float32Array(3 * area), brilho = Float32Array.from(mapa, (v) => v / 255);
  const fechado = deslizar(deslizar(brilho, 7, Math.max), 7, Math.min), falhas = fechado.map((v, i) => v - brilho[i]);
  const compactas = deslizar(deslizar(falhas, 2, Math.min), 2, Math.max);
  for (let i = 0; i < area; i++) {
    x[i] = (mapa[i] - pixel_media) / pixel_desvio;
    x[area + i] = falhas[i] * 8 - 1;
    x[2 * area + i] = compactas[i] * 8 - 1;
  }
  return x;
}

function reduzir(x, canaisX, lado) {
  const m = lado / 2, y = new Float32Array(canaisX * m * m);
  for (let c = 0; c < canaisX; c++) for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) {
    const o = c * lado * lado + 2 * i * lado + 2 * j;
    y[c * m * m + i * m + j] = Math.max(x[o], x[o + 1], x[o + lado], x[o + lado + 1]);
  }
  return y;
}

function orientacoes(mapa) {
  const girado = (m) => m.map((_, k) => m[(k % LADO) * LADO + LADO - 1 - Math.floor(k / LADO)]);
  const espelhado = (m) => m.map((_, k) => m[k - (k % LADO) + LADO - 1 - (k % LADO)]);
  const lista = [Float32Array.from(mapa)];
  for (let v = 0; v < 3; v++) lista.push(girado(lista[v]));
  return lista.flatMap((m) => [m, espelhado(m)]);
}
