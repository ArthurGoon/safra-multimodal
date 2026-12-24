// A estação inteira em uma faixa: a chuva cai do alto, semana a semana, e embaixo cada monte de grãos é a colheita
// prevista se as cinco semanas secas caíssem em volta daquela semana.
import { COR, escrever, limitar, num, preparar, sorteio } from "./desenho.js";
import { SEMANAS } from "./rede.js";
import { EIXO, JANELA, SECA, comSeca } from "./talhao.js";

const MAX_CHUVA = 100, MEIO = (SECA - 1) / 2;

export class Estacao {
  constructor(canvas, alca, bandeira) {
    Object.assign(this, { canvas, alca, bandeira });
    this.altura = new Float32Array(SEMANAS);  // montes, em t/ha, andando até o alvo
    this.vista = new Float32Array(SEMANAS);   // 0 = ainda não descoberto, 1 = à mostra
    this.chuva = new Float32Array(SEMANAS);
    const r = sorteio(77);
    this.graos = Array.from({ length: 240 }, () => [r(), r(), r(), r()]);
  }

  medidas() {
    const { width: L, height: A } = this.canvas.getBoundingClientRect(), estreita = L < 600;
    const esquerda = estreita ? 40 : 84, direita = L - (estreita ? 4 : 10), passo = (direita - esquerda) / SEMANAS;
    const ceu = 26, chao = A - (estreita ? 53 : 56), meio = Math.round(ceu + (chao - ceu) * 0.34);
    return { L, A, estreita, esquerda, direita, passo, ceu, meio, chao, x: (semana) => esquerda + semana * passo };
  }

  /** Semana (0 a 39) embaixo de um ponto da tela. */
  semanaEm(clientX) {
    const m = this.medidas();
    return (clientX - this.canvas.getBoundingClientRect().left - m.esquerda) / m.passo;
  }

  /** Um quadro. Devolve true enquanto algo ainda se move. */
  desenhar(estado, secas, dt, revelar) {
    const [ctx, L] = preparar(this.canvas), m = this.medidas(), { passo, ceu, meio, chao, x, estreita } = m;
    const atual = comSeca(estado.chuva, estado.seca), passoSuave = 1 - Math.exp(-dt * 11);
    let mexendo = false;
    const andar = (lista, k, alvo) => {
      const d = alvo - lista[k];
      if (Math.abs(d) < 0.004) lista[k] = alvo;
      else { lista[k] += d * passoSuave; mexendo = true; }
      return lista[k];
    };
    const topo = EIXO[estado.cultura], marcas = topo > 5 ? [3, 6, 9] : [1.5, 3, 4.5], chave = JSON.stringify([estado.semana, estado.irrigado, estado.chuva]);
    if (secas?.completa && secas !== this.secas) { // guarda a colheita anterior, para mostrar de onde veio
      if (this.secas && this.chave !== chave && this.cultura === estado.cultura) Object.assign(this, { fantasma: this.secas, idade: 0 });
      Object.assign(this, { secas, chave, cultura: estado.cultura });
    }
    this.idade = (this.idade ?? 9) + dt;
    const y = (t) => chao - (t / topo) * (chao - meio - 12);

    // hora em que a água mais pesa, contada do plantio
    const p = estado.semana - 1, a = x(p + JANELA[0]), b = x(Math.min(SEMANAS, p + JANELA[1]));
    ctx.fillStyle = "rgba(246,230,189,.07)";
    ctx.fillRect(a, ceu, b - a, chao - ceu);

    // faixa seca
    if (estado.seca !== null) {
      const luz = ctx.createLinearGradient(0, ceu, 0, chao);
      luz.addColorStop(0, "rgba(229,141,92,.50)");
      luz.addColorStop(1, "rgba(229,141,92,.16)");
      ctx.fillStyle = luz;
      ctx.fillRect(x(estado.seca), ceu, SECA * passo, chao - ceu);
    }

    // chuva pendurada no céu
    ctx.strokeStyle = COR.apagado;
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.moveTo(m.esquerda, ceu);
    ctx.lineTo(m.direita, ceu);
    ctx.stroke();
    ctx.globalAlpha = 1;
    const altoChuva = meio - ceu - 12;
    for (let k = 0; k < SEMANAS; k++) {
      const v = andar(this.chuva, k, atual[k]), h = (Math.min(v, MAX_CHUVA) / MAX_CHUVA) * altoChuva, w = passo * 0.62, cx = x(k) + passo * 0.19;
      if (atual[k] < estado.chuva[k]) { // o que a seca tirou
        ctx.strokeStyle = "rgba(246,230,189,.55)";
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(cx + 0.5, ceu, w - 1, (Math.min(estado.chuva[k], MAX_CHUVA) / MAX_CHUVA) * altoChuva);
        ctx.setLineDash([]);
      }
      if (h < 0.5) continue;
      ctx.fillStyle = COR.agua;
      ctx.beginPath();
      ctx.roundRect(cx, ceu, w, h, [0, 0, w / 2, w / 2]);
      ctx.fill();
    }

    ctx.strokeStyle = "rgba(246,230,189,.16)";
    for (const v of marcas) {
      ctx.beginPath();
      ctx.moveTo(m.esquerda, y(v));
      ctx.lineTo(m.direita, y(v));
      ctx.stroke();
      escrever(ctx, num(v, v % 1 ? 1 : 0), m.esquerda - 8, y(v) + 5, { alinha: "right", tamanho: 14, cor: COR.apagado });
    }
    if (secas?.semSeca) {
      const semSeca = y(secas.semSeca);
      for (let k = 0; k < SEMANAS; k++) {
        const aqui = estado.seca !== null && k === estado.seca + MEIO;
        const valor = (aqui && secas.agora) || secas.secas[k - MEIO]; // o monte aceso é sempre o número da página
        if (valor === undefined || valor === null) continue;
        const mostra = andar(this.vista, k, revelar(k) ? 1 : 0), t = andar(this.altura, k, valor) * mostra;
        const cx = x(k) + passo * 0.1, w = passo * 0.8, alto = y(t);
        if (mostra > 0.02) {
          ctx.globalAlpha = secas.velha && !aqui ? 0.45 : 1; // a conta deste talhão ainda está vindo
          ctx.fillStyle = "rgba(196,104,60,.38)"; // o que faltou para a colheita sem seca
          ctx.fillRect(cx, semSeca, w, Math.max(0, alto - semSeca));
          this.monte(ctx, cx, alto, w, chao - alto, aqui, k);
          ctx.globalAlpha = 1;
        }
        if (aqui && mostra > 0.5) escrever(ctx, num(valor), x(k) + passo / 2, alto - 7, { tamanho: estreita ? 17 : 22, peso: 700, alinha: "center", fonte: "Adventor" });
      }
      const some = Math.min(1, 5 - this.idade);
      if (this.fantasma && some > 0) { // contorno da colheita de antes do gesto
        ctx.globalAlpha = some;
        ctx.strokeStyle = COR.palha;
        ctx.lineWidth = 2;
        let ponta = null;
        for (let k = 0; k < SEMANAS; k++) {
          const v = this.fantasma.secas[k - MEIO];
          if (v === undefined || v === null || Math.abs(v - (secas.secas[k - MEIO] ?? 0)) < topo * 0.02) continue;
          if ((estado.seca !== null && k === estado.seca + MEIO) || (x(k + 1) > m.direita - 130 && Math.abs(y(v) - semSeca) < 24)) continue; // não risca os números
          ponta ??= [x(k) - 6, y(v)];
          ctx.beginPath();
          ctx.moveTo(x(k) + passo * 0.06, y(v));
          ctx.lineTo(x(k) + passo * 0.94, y(v));
          ctx.stroke();
        }
        if (ponta && estreita) escrever(ctx, "― antes", m.esquerda + 4, y(topo) + 14, { tamanho: 14 });
        else if (ponta) {
          ctx.fillStyle = COR.noite;
          ctx.fillRect(Math.max(m.esquerda, ponta[0] - 46), ponta[1] - 10, 48, 20);
          escrever(ctx, "antes", Math.max(m.esquerda, ponta[0] - 46) + 5, ponta[1] + 5, { tamanho: 14 });
        }
        ctx.globalAlpha = 1;
        ctx.lineWidth = 1;
        mexendo = true;
      }
      ctx.strokeStyle = COR.palha;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(m.esquerda, semSeca);
      ctx.lineTo(m.direita, semSeca);
      ctx.stroke();
      ctx.setLineDash([]);
      const texto = estreita ? `sem seca: ${num(secas.semSeca)}` : `sem seca: ${num(secas.semSeca)} t/ha`;
      escrever(ctx, texto, m.direita, semSeca - 8, { alinha: "right", tamanho: 15 });
    }

    if (estado.irrigado) { // a água da irrigação entra do plantio em diante
      ctx.fillStyle = "#5fb3a1";
      for (let k = p; k < Math.min(SEMANAS, p + 20); k++) {
        const h = (Math.min(this.chuva[k] ?? 0, MAX_CHUVA) / MAX_CHUVA) * altoChuva;
        for (const d of estreita ? [0.5] : [0.3, 0.7]) ctx.fillRect(x(k + d) - 1.5, ceu + h + 4, 3, 9);
      }
    }

    // chão, plantio e régua de semanas
    ctx.fillStyle = COR.argila;
    ctx.fillRect(m.esquerda, chao, m.direita - m.esquerda, 3);
    const px = x(p);
    ctx.fillStyle = COR.trigo;
    ctx.fillRect(px - 1.5, ceu, 3, chao - ceu);
    const regua = chao + 20;
    for (const k of estreita ? [1, 10, 20, 30, 40] : [1, 5, 10, 15, 20, 25, 30, 35, 40]) {
      escrever(ctx, k, x(k - 0.5), regua, { alinha: "center", tamanho: 14, cor: COR.apagado });
    }
    const meia = limitar((a + b) / 2, m.esquerda + 120, L - 130);
    ctx.strokeStyle = COR.apagado;
    ctx.beginPath();
    ctx.moveTo(a + 1, regua + 6);
    ctx.lineTo(a + 1, regua + 11);
    ctx.lineTo(b - 1, regua + 11);
    ctx.lineTo(b - 1, regua + 6);
    ctx.stroke();
    escrever(ctx, estreita ? "quando a água mais importa" : "quando a água mais importa: de 2 a 11 semanas depois do plantio", meia, regua + 27, { alinha: "center", tamanho: 14, cor: COR.palha });

    // rótulos dos dois eixos
    escrever(ctx, "chuva", 0, ceu + 14, { tamanho: 14, cor: COR.agua });
    if (!estreita) escrever(ctx, "por semana", 0, ceu + 31, { tamanho: 14, cor: COR.apagado });
    escrever(ctx, estreita ? "t/ha" : "colheita", 0, chao - (estreita ? 4 : 21), { tamanho: 14, cor: estreita ? COR.apagado : COR.trigo });
    if (!estreita) escrever(ctx, "t/ha", 0, chao - 4, { tamanho: 14, cor: COR.apagado });
    if (!estreita) escrever(ctx, "semana", 0, regua, { tamanho: 14, cor: COR.apagado });

    this.encaixar(estado, m, px);
    return mexendo;
  }

  monte(ctx, x, topo, w, h, aqui, k) {
    ctx.fillStyle = aqui ? "#d9a03f" : "#94692b";
    ctx.beginPath();
    ctx.roundRect(x, topo, w, h, [Math.min(4, w / 3), Math.min(4, w / 3), 0, 0]);
    ctx.fill();
    ctx.save();
    ctx.clip();
    const tamanho = Math.max(1.6, w * 0.085), quantos = Math.min(this.graos.length, Math.round((h * w) / (tamanho * tamanho * 9)));
    for (let g = 0; g < quantos; g++) {
      const [a, b, giro, luz] = this.graos[(g * 7 + k * 13) % this.graos.length];
      ctx.fillStyle = aqui ? (luz > 0.5 ? "#fbe3a0" : "#f0c568") : luz > 0.5 ? "#d5a448" : "#bd8b39";
      ctx.beginPath();
      ctx.ellipse(x + ((a + g * 0.618) % 1) * w, topo + ((b + g * 0.382) % 1) * h, tamanho * 1.5, tamanho * 0.8, giro * 3.14, 0, 6.3);
      ctx.fill();
    }
    ctx.restore();
  }

  /** Põe as duas alças, que são botões de verdade, em cima do desenho. */
  encaixar(estado, m, px) {
    const seca = estado.seca !== null, largura = Math.max(82, SECA * m.passo);
    this.alca.hidden = !seca;
    if (seca) {
      this.alca.style.width = `${largura}px`;
      this.alca.style.transform = `translate(${m.x(estado.seca + SECA / 2) - largura / 2}px, ${m.meio - 18}px)`;
    }
    this.bandeira.style.transform = `translate(${px - 2}px, ${m.ceu - 26}px)`;
  }
}
