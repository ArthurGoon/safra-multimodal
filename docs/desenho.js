// Peças comuns aos desenhos da página: números em português, canvas na resolução da tela e grãos.
export const $ = (id) => document.getElementById(id);
export const semMovimento = matchMedia("(prefers-reduced-motion: reduce)");

export const num = (v, casas = 1) => v.toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });
export const pct = (v) => `${Math.round(100 * v)}%`;
export const limitar = (v, a, b) => Math.min(b, Math.max(a, v));
export const suave = (x) => { const t = limitar(x, 0, 1); return t * t * (3 - 2 * t); };

export const COR = {
  noite: "#1e110b", terra: "#2b1910", torrao: "#4a2b1b", argila: "#c4683c", barro: "#e58d5c",
  palha: "#f6e6bd", trigo: "#e8bf62", graoEscuro: "#b98a35", folha: "#a9c25a", agua: "#d9e4dc", apagado: "#c9b48d",
};

/** Prepara o canvas para a densidade da tela e devolve o contexto já em pixels da página. */
export function preparar(canvas) {
  const { width: L, height: A } = canvas.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(L * d) || canvas.height !== Math.round(A * d)) {
    canvas.width = Math.round(L * d);
    canvas.height = Math.round(A * d);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(d, 0, 0, d, 0, 0);
  ctx.clearRect(0, 0, L, A);
  return [ctx, L, A];
}

/** Sorteio com semente: o mesmo grão cai sempre no mesmo lugar. */
export function sorteio(semente) {
  let s = semente;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

export function escrever(ctx, texto, x, y, { cor = COR.palha, tamanho = 15, peso = 400, alinha = "left", fonte = "Lato" } = {}) {
  ctx.font = `${peso} ${tamanho}px ${fonte}, sans-serif`;
  ctx.fillStyle = cor;
  ctx.textAlign = alinha;
  ctx.fillText(texto, x, y);
  return ctx.measureText(texto).width;
}
