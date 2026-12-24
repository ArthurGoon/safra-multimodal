// A rede trabalha aqui, fora da tela principal, para o arraste não travar.
// Só o pedido mais novo interessa: se chega outro no meio da conta, o antigo é abandonado.
import { Calculadora, contribuicoes } from "./calculo.js";
import { Rede, SEMANAS } from "./rede.js";
import { SECA, aguaNaJanela, comSeca, tipico } from "./talhao.js";

export class Pensador {
  constructor(descricao, pesos, minimoDeAgua, responder) {
    this.calculo = new Calculadora(new Rede(descricao, pesos));
    this.minimo = minimoDeAgua;
    this.responder = responder;
  }

  /** Sem irrigação e quase sem chuva não há exemplos na base, e qualquer número seria chute. */
  semExemplo(t) {
    return !t.irrigado && aguaNaJanela(t.chuva, t.semana) < this.minimo;
  }

  async pensar(pedido, t) {
    this.pedido = pedido;
    const { calculo } = this, plantado = { ...t, chuva: comSeca(t.chuva, t.seca) };
    const resposta = { pedido, tipo: "agora", semExemplo: this.semExemplo(plantado) };
    if (!resposta.semExemplo) {
      this.responder({ pedido, tipo: "previa", atual: calculo.estimar(plantado) });
      await new Promise((ok) => setTimeout(ok)); // dá vez a um pedido mais novo
      if (this.pedido !== pedido) return;
      Object.assign(resposta, contribuicoes(calculo, plantado, tipico(t.cultura, t.regiao)));
      resposta.semNada = calculo.prever({ ...plantado, manchas: [], linhas: [] });
      resposta.semRiscos = calculo.prever({ ...plantado, linhas: [] });
    }
    resposta.sinais = calculo.sinais(plantado);
    this.responder(resposta);
    await this.colheitaPorSeca(pedido, t);
  }

  /** Colheita prevista com a seca em cada semana possível, com e sem irrigação. */
  async colheitaPorSeca(pedido, t) {
    const prever = (chuva, irrigado) => {
      const caso = { ...t, chuva, irrigado };
      return this.semExemplo(caso) ? null : this.calculo.prever(caso);
    };
    const curva = { pedido, tipo: "secas", completa: false, semSeca: prever(t.chuva, t.irrigado), secas: [], pior: {} };
    const ultima = SEMANAS - SECA, uma = async (inicio) => {
      await new Promise((ok) => setTimeout(ok));
      if (this.pedido === pedido) curva.secas[inicio] = prever(comSeca(t.chuva, inicio), t.irrigado);
      return this.pedido === pedido;
    };
    // primeiro uma semana a cada quatro, com o meio interpolado, para a curva já andar; depois as outras
    const marcos = [...Array(9).keys()].map((k) => 4 * k).concat(ultima);
    for (const inicio of marcos) if (!(await uma(inicio))) return;
    const rascunho = [...curva.secas];
    marcos.slice(1).forEach((fim, k) => {
      const [de, a, b] = [marcos[k], rascunho[marcos[k]], rascunho[fim]];
      for (let i = de + 1; i < fim; i++) rascunho[i] = a === null || b === null ? null : a + ((b - a) * (i - de)) / (fim - de);
    });
    this.responder({ ...curva, secas: rascunho });
    for (let inicio = 0; inicio <= ultima; inicio++) if (!marcos.includes(inicio) && !(await uma(inicio))) return;
    const outra = curva.secas.map((_, inicio) => prever(comSeca(t.chuva, inicio), !t.irrigado)); // a chuva já está na memória, só muda a tabela
    const perda = (base, lista) => (base === null ? null : base - Math.min(...lista.filter((v) => v !== null)));
    curva.pior = { esta: perda(curva.semSeca, curva.secas), outra: perda(prever(t.chuva, !t.irrigado), outra) };
    curva.completa = true;
    this.responder(curva);
  }
}

if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
  let pensador;
  self.onmessage = ({ data }) => {
    if (data.descricao) pensador = new Pensador(data.descricao, data.pesos, data.minimo, (r) => self.postMessage(r));
    else pensador.pensar(data.pedido, data.talhao);
  };
}
