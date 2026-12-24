// Previsão de um talhão fictício e peso de cada fonte na diferença para o talhão típico.
import { desenharMapa } from "./talhao.js";

/** Guarda os resumos já calculados de cada fonte, porque só uma muda por vez. */
export class Calculadora {
  constructor(rede) {
    this.rede = rede;
    this.guardados = new Map();
  }

  lembrar(chave, conta) {
    if (!this.guardados.has(chave)) {
      if (this.guardados.size > 2000) this.guardados.clear();
      this.guardados.set(chave, conta());
    }
    return this.guardados.get(chave);
  }

  /** A rede só vê a chuva do plantio em diante: o que caiu antes não muda o resumo. */
  agua(cultura, semana, chuva) {
    return this.lembrar(`c${JSON.stringify([cultura, semana, chuva.slice(semana - 1)])}`, () => this.rede.resumoChuva(chuva, semana, cultura));
  }

  resumos({ cultura, regiao, solo, area, adubo, semana, irrigado, chuva, manchas, linhas }) {
    return {
      tabela: this.rede.resumoTabela({ cultura, regiao, solo, area, adubo, semana, irrigado }),
      agua: this.agua(cultura, semana, chuva),
      mapas: this.lembrar(`m${JSON.stringify([solo, manchas, linhas])}`, () => this.rede.resumoMapa(desenharMapa(solo, manchas, linhas))),
    };
  }

  prever(t) {
    const { tabela, agua, mapas } = this.resumos(t);
    return this.rede.juntar(t.cultura, tabela, agua, mapas);
  }

  /** Estimativa imediata, com o mapa lido em uma posição em vez de oito. Só serve para o número já sair andando. */
  estimar(t) {
    const tabela = this.rede.resumoTabela(t), agua = this.agua(t.cultura, t.semana, t.chuva);
    return this.rede.juntar(t.cultura, tabela, agua, [this.rede.resumoMapaOrientado(desenharMapa(t.solo, t.manchas, t.linhas))]);
  }

  /** Os 64 números em que a rede resume cada fonte antes de juntar as três. O do mapa é a média das oito posições. */
  sinais(t) {
    const { tabela, agua, mapas } = this.resumos(t);
    return { lavoura: tabela, chuva: agua, mapa: agua.map((_, k) => mapas.reduce((soma, m) => soma + m[k], 0) / mapas.length) };
  }
}

const FONTES = {
  lavoura: ["solo", "adubo", "irrigado"],
  chuva: ["semana", "chuva"],
  mapa: ["manchas", "linhas"],
};

/** Valor de Shapley de cada fonte: média da mudança que ela causa em todas as ordens possíveis. */
export function contribuicoes(calculo, atual, referencia) {
  const nomes = Object.keys(FONTES), previsto = [];
  for (let quais = 0; quais < 8; quais++) {
    const misto = { ...referencia };
    nomes.forEach((nome, k) => {
      if (quais & (1 << k)) for (const campo of FONTES[nome]) misto[campo] = atual[campo];
    });
    previsto.push(calculo.prever(misto));
  }
  const partes = Object.fromEntries(nomes.map((nome, k) => {
    const eu = 1 << k, [a, b] = [0, 1, 2].filter((i) => i !== k).map((i) => 1 << i);
    const ganho = (outros) => previsto[outros | eu] - previsto[outros];
    return [nome, ganho(0) / 3 + (ganho(a) + ganho(b)) / 6 + ganho(a | b) / 3];
  }));
  return { atual: previsto[7], referencia: previsto[0], partes };
}
