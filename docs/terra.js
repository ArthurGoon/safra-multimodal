// O terreno visto do avião: um único plano, desenhado por um shader, com a câmera que as cenas movem.
// Sem WebGL 2, o mesmo talhão sai em um canvas 2D mais simples, com a mesma câmera.
import { LADO } from "./rede.js";

// Escala de vegetação, a mesma da página inteira: terra exposta, palha, amarelo e verde.
export const VEGETACAO = [[20, [150, 74, 42]], [70, [186, 122, 58]], [108, [214, 184, 84]], [145, [139, 164, 62]],
  [190, [62, 122, 48]], [255, [24, 74, 38]]];
export function corDaVegetacao(v) {
  const k = Math.max(1, VEGETACAO.findIndex(([limite]) => v <= limite)), [a, ca] = VEGETACAO[k - 1], [b, cb] = VEGETACAO[k];
  const p = Math.max(0, (v - a) / (b - a));
  return ca.map((c, i) => c + (cb[i] - c) * p);
}

const VERTICE = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`;

const FRAGMENTO = `#version 300 es
precision highp float;
out vec4 saida;
uniform vec2 tela;            // tamanho do canvas em pixels
uniform float tempo;
uniform vec3 olho;            // posição da câmera
uniform vec4 giro;            // inclinação, rumo, distância focal e nada
uniform vec2 desvio;          // deslocamento do centro da imagem
uniform sampler2D ruido, liso, escala;
uniform sampler2D cru;
uniform vec4 pincel;          // x, y, raio e força do anel
uniform vec3 corPincel;
uniform float chuva, pivo, angulo, pixels, foco, troca;
uniform vec2 culturas;         // a que sai e a que entra
uniform vec4 riscos[4];
uniform float quantos;

vec4 N(vec2 p){ return texture(ruido, p); }
float acaso(vec2 c){ return texelFetch(ruido, ivec2(mod(c, 256.)), 0).r; }

const vec2 SOL = vec2(-.80, -.34);   // para onde a luz aponta no chão: sol baixo, à direita e ao fundo
const vec3 TERRA = vec3(.47, .245, .145), ESTRADA = vec3(.74, .47, .29);

// copas de árvore em uma grade: cobertura e luz
vec2 copas(vec2 p, float passo){
  vec2 q = p / passo, c = floor(q), f = q - c - .5;
  float a = acaso(c + 17.), b = acaso(c.yx + 71.);
  f -= (vec2(a, b) - .5) * .42;
  float r = .26 + .2 * acaso(c + 133.), borda = N(p * 3.1).r * .1;
  float d = length(f) + borda;
  return vec2(smoothstep(r, r - .07, d), .5 + .5 * dot(f / r, -normalize(SOL)));
}

// linhas de plantio: altura do perfil e inclinação para a luz, sumindo quando ficam finas demais para a tela
vec2 sulcos(vec2 p, vec2 dir, float n, float onda){
  float fase = (dot(p, dir) + onda) * n, largura = fwidth(fase), s = 6.2832 * fase;
  float some = 1. - smoothstep(.28, .62, largura);
  return vec2(sin(s), cos(s) * dot(dir, SOL)) * some;
}

vec3 lavouraVizinha(vec2 p, out float alto){
  vec2 q = p / 2.26 + .5;
  float col = floor(q.x), sobe = col == 0. ? 0. : .2 + .6 * acaso(vec2(col, 9.));
  q.y += sobe;
  vec2 c = vec2(col, floor(q.y)), f = q - c;
  float tipo = acaso(c * 3. + 41.), corte = acaso(c * 7. + 11.);
  if (c == vec2(0., -1.)) { tipo = .1; corte = .3; }                                       // terra arada em frente ao talhão
  vec2 borda = min(f, 1. - f);
  if (corte > .45) { float k = corte > .72 ? 3. : 2.; float g = f.x * k; tipo = acaso(vec2(c.x * 5. + floor(g), c.y * 3. + 90.)); g = fract(g); borda.x = min(borda.x, min(g, 1. - g) / k); }
  float ang = 3.1416 * acaso(c + 200.) , grande = N(p * .035 + tipo).g, fino = N(p * .9).b;
  vec2 dir = vec2(cos(ang), sin(ang));
  float onda = .10 * (N(p * .02 + tipo * 3.).g - .5);
  vec2 s = sulcos(p, dir, 21. + 12. * corte, onda);
  vec3 cor;
  alto = 1.;
  if (tipo < .22) { cor = TERRA * (.72 + .5 * grande); alto = .8; }                       // terra arada
  else if (tipo < .47) { cor = mix(vec3(.88, .70, .38), vec3(.74, .55, .27), grande); }   // palha
  else if (tipo < .74) { cor = mix(vec3(.38, .47, .20), vec3(.24, .37, .16), grande); }   // verde
  else if (tipo < .88) { cor = mix(vec3(.68, .62, .27), vec3(.52, .53, .22), grande); }   // no ponto de virar
  else { cor = mix(vec3(.42, .43, .20), vec3(.50, .41, .22), grande); alto = .3; s *= .25; } // pasto
  // alguns quadros têm o círculo do pivô de irrigação
  if (corte < .16) { float d = length(f - .5); cor = mix(cor * .92, mix(vec3(.20, .37, .13), vec3(.33, .45, .16), fract(d * 3.7 + tipo) ), smoothstep(.455, .445, d)); s = mix(s, vec2(sin(d * 190.), 0.) * .5, step(d, .45)); }
  cor *= 1. + s.x * .09 + s.y * .16 + (fino - .5) * .26;
  float e = min(borda.x, borda.y) * 2.26;
  float mato = smoothstep(.075, .06, e + (fino - .5) * .03);
  cor = mix(cor, vec3(.36, .37, .16) * (.8 + .5 * fino), mato);
  float w = fwidth(e) + .004;
  cor = mix(cor, ESTRADA * (.85 + .35 * fino), smoothstep(.032 + w, .032 - w, e) * .95);
  return cor;
}

// fileiras por talhão e tom das folhas de cada cultura: milho espaçado, soja fechada, trigo fino e dourado
float fileiras(float c){ return c < .5 ? 27. : c < 1.5 ? 41. : 66.; }
vec3 tom(float c){ return c < .5 ? vec3(1.) : c < 1.5 ? vec3(.86, 1.05, .92) : vec3(1.16, 1.02, .78); }

vec3 talhao(vec2 p){
  float frente = p.x * .5 + p.y * .28 + .8, nova = step(frente, troca * 1.7), cultura = mix(culturas.x, culturas.y, nova), n = fileiras(cultura);
  vec2 uv = vec2(p.x, -p.y) * .5 + .5;
  vec2 torto = (N(p * .55).gb - .5) * .035;
  float v = texture(liso, uv + torto * (1. - pixels)).r * 255.;
  float fino = N(p * 1.7).b, medio = N(p * .37 + .3).g;
  // curvas de nível: as linhas de plantio acompanham o relevo
  float onda = .16 * sin(p.x * 1.9 + .5) + .07 * sin(p.x * 4.3 - p.y * 2.2) + .05 * p.y * p.x;
  vec2 dir = normalize(vec2(.16, 1.));
  vec2 s = sulcos(p, dir, n, onda);
  float terraco = smoothstep(.93, .995, abs(sin(3.1416 * (dot(p, dir) + onda) * 3.)));
  // a vegetação rala abre entre as linhas antes de sumir
  float falta = v + (medio - .5) * 34. + (fino - .5) * 40. + s.x * 13.;
  vec3 folha = texture(escala, vec2(clamp(falta, 0., 255.) / 255., .5)).rgb;
  float chao = smoothstep(96., 48., falta);
  vec3 solo = TERRA * (1.02 + .55 * (fino - .5) + .22 * s.x) + vec3(.09, .03, .01);
  folha *= tom(cultura);
  if (cultura > .5 && cultura < 1.5) s.x *= .55;
  vec3 cor = mix(folha * (1. + s.x * .13 + s.y * .24 + (fino - .5) * .42), solo, chao * .92);
  cor *= 1. - terraco * .16;
  cor = mix(cor, vec3(1., .95, .75), smoothstep(.05, 0., abs(frente - troca * 1.7)) * step(.001, troca) * step(troca, .999) * .6);
  // risco fino: duas marcas de roda, claras, que cortam a plantação sem abrir falha
  for (int k = 0; k < 4; k++) {
    if (float(k) >= quantos) break;
    vec2 a = riscos[k].xy, ab = riscos[k].zw - a, q = p - a;
    float t = dot(q, ab) / dot(ab, ab), d = length(q - ab * t), w = fwidth(d) + .001;
    cor = mix(cor, vec3(.93, .80, .56) * (.85 + .3 * fino), smoothstep(.0085 + w, .0085 - w * .5, abs(d - .021)) * step(abs(t - .5), .5) * .92);
  }
  // vento: faixas de brilho que correm pela plantação
  float vento = N(p * .16 + vec2(tempo * .012, tempo * .005)).g * N(p * .5 + vec2(tempo * .03, tempo * .01)).b;
  cor *= 1. + (1. - chao) * smoothstep(.24, .42, vento) * .20;
  // irrigação: o braço do pivô gira e deixa a terra molhada para trás
  if (pivo > .001) {
    float d = length(p), a = atan(p.y, p.x), atras = mod(angulo - a, 6.2832) / 6.2832;
    float dentro = smoothstep(.965, .95, d);
    cor *= 1. - pivo * dentro * .30 * exp(-atras * 3.2);
    float rodas = abs(fract(d * 5.2 - .1) - .5) * 2.;
    cor = mix(cor, TERRA * 1.25, pivo * dentro * smoothstep(.93, .99, rodas) * .55);
    vec2 u = vec2(cos(angulo), sin(angulo));
    float ao = dot(p, u), lado = abs(p.x * u.y - p.y * u.x), sombra = abs((p - SOL * .035).x * u.y - (p - SOL * .035).y * u.x);
    float w = fwidth(lado) * .8, comp = step(0., ao) * step(ao, .955);
    cor = mix(cor, cor * .35, pivo * comp * smoothstep(.012 + w, .004, sombra) * .7);
    float gotas = smoothstep(.085, 0., lado) * step(.5, N(p * 6. + tempo * .7).r) ;
    cor = mix(cor, vec3(1., .97, .88), pivo * comp * gotas * .30);
    cor = mix(cor, vec3(.96, .93, .84), pivo * comp * smoothstep(.007 + w, .007 - w * .5, lado));
  }
  // o que a rede recebe: 16 por 16 valores
  if (pixels > .001) {
    float bruto = texture(cru, uv).r;
    vec2 g = abs(fract(uv * 16.) - .5);
    vec3 quadro = texture(escala, vec2(bruto, .5)).rgb * (1. - .35 * smoothstep(.47, .5, max(g.x, g.y)));
    cor = mix(cor, quadro, pixels);
  }
  return cor;
}

float rio(vec2 p){ return p.x + 5.4 + 1.1 * sin(p.y * .42 + 1.) + .45 * sin(p.y * 1.13); }

vec3 chao(vec2 p, float longe){
  float m = max(abs(p.x), abs(p.y)), alto;
  vec3 cor = m < 1. ? talhao(p) : lavouraVizinha(p, alto);
  float fora = step(1., m) * (1. - foco);
  if (fora > .0) {
    float r = abs(rio(p)), mata = smoothstep(.62, .45, r + (N(p * .13).g - .5) * .9);
    float renque = smoothstep(.13, .11, abs(p.y - 1.13)) * step(abs(p.x - .2), 3.6) + smoothstep(.10, .09, abs(p.x + 1.13)) * step(-3.6, p.y) * step(p.y, 1.13);
    renque = max(renque, smoothstep(.12, .10, abs(p.x - 3.39)) * step(1.6, p.y));
    float arvores = max(mata, renque * step(.16, acaso(floor(p / .082) + 5.)));
    if (arvores > .01) {
      vec2 sombra = copas(p - SOL * .055, .082), copa = copas(p, .082);
      cor = mix(cor, cor * .36, sombra.x * arvores * .8);
      vec3 folhas = mix(vec3(.12, .17, .07), vec3(.60, .58, .24), copa.y * copa.y) * (.7 + .6 * N(p * 2.3).b);
      cor = mix(cor, folhas, copa.x * arvores);
    }
    float agua = smoothstep(.135, .12, r + (N(p * .4).g - .5) * .06);
    cor = mix(cor, mix(vec3(.30, .27, .20), vec3(.98, .80, .50), smoothstep(.42, .6, N(p * vec2(.8, .3) + tempo * .004).g) * .8), agua);
  }
  if (pincel.w > .001) {
    float d = abs(length(p - pincel.xy) - pincel.z), w = fwidth(d) + .0015;
    cor = mix(cor, vec3(.10, .05, .02), smoothstep(w * 5., 0., d) * pincel.w * .5);
    cor = mix(cor, corPincel, smoothstep(w * 2.2, w, d) * pincel.w);
    cor = mix(cor, corPincel, step(length(p - pincel.xy), pincel.z) * pincel.w * .14);
  }
  return cor;
}

void main(){
  vec2 uv = (gl_FragCoord.xy - .5 * tela - desvio) / giro.z;
  float ci = cos(giro.x), si = sin(giro.x), cr = cos(giro.y), sr = sin(giro.y);
  vec3 frente = vec3(sr * ci, cr * ci, -si), direita = vec3(cr, -sr, 0.), cima = vec3(sr * si, cr * si, ci);
  vec3 raio = normalize(frente + uv.x * direita + uv.y * cima);
  vec3 ceu = mix(vec3(.985, .80, .52), vec3(.80, .60, .45), smoothstep(0., .28, raio.z));
  ceu += vec3(.25, .16, .05) * pow(max(0., dot(raio, normalize(vec3(.62, .78, .06)))), 9.);
  vec3 cor = ceu;
  float longe = 60.;
  if (raio.z < -.004) {
    float t = olho.z / -raio.z;
    vec2 p = olho.xy + raio.xy * t;
    longe = t;
    cor = chao(p, t);
    // sombra das nuvens passando e luz rasante de fim de tarde
    float nuvem = N(p * .021 + vec2(tempo * .0011, -tempo * .0006)).g;
    float luz = mix(1., mix(.60, 1.16, smoothstep(.40, .55, nuvem)), (1. - max(pixels, chuva) * .9) * smoothstep(.95, 1.2, max(abs(p.x), abs(p.y))));
    cor *= luz * mix(vec3(1.16, 1.04, .87), vec3(1.), pixels);
    if (max(abs(p.x), abs(p.y)) < 1.) cor = mix(cor, vec3(dot(cor, vec3(.3, .55, .15))), .17 * (1. - pixels));
    cor = mix(cor, vec3(dot(cor, vec3(.3, .5, .2))) * vec3(.62, .60, .58), chuva * .42 * (1. - pixels));
    float bruma = 1. - exp(-pow(max(0., t - olho.z * 1.35) * .052, 1.5));
    cor = mix(cor, mix(ceu, vec3(.62, .56, .50), chuva * .7), bruma * .94);
    // só o talhão importa quando a rede o lê
    float fora = smoothstep(1.02, 1.10, max(abs(p.x), abs(p.y)));
    cor = mix(cor, vec3(.118, .066, .042), foco * fora);
  }
  if (chuva > .01) {
    vec2 q = gl_FragCoord.xy / tela.y;
    float gota = 0.;
    for (int k = 0; k < 3; k++) {
      float e = 34. + 22. * float(k);
      vec2 r = vec2(q.x * e + q.y * e * .10, q.y * (2.6 + float(k)) + tempo * (3.4 - .5 * float(k)));
      vec2 c = floor(vec2(r.x, r.y + acaso(vec2(floor(r.x), float(k) * 31.)) * 9.));
      float f = fract(r.y + acaso(vec2(floor(r.x), float(k) * 31.)) * 9.), x = abs(fract(r.x) - .5);
      gota += step(1. - chuva * .55, acaso(c + float(k) * 57.)) * smoothstep(.09, .0, x) * smoothstep(0., .5, f) * smoothstep(1., .8, f) * (.5 - .12 * float(k));
    }
    cor = mix(cor, vec3(.93, .90, .84), gota * .6 * (1. - foco));
  }
  vec2 borda = gl_FragCoord.xy / tela - .5;
  cor *= 1. - dot(borda, borda) * .42 * (1. - foco);
  saida = vec4(pow(clamp(cor, 0., 1.), vec3(.96)), 1.);
}`;

// ---------- texturas ----------
function ruidoBase(lado = 256) {
  let semente = 11;
  const acaso = () => ((semente = (semente * 48271) % 2147483647) / 2147483647);
  const branco = Float32Array.from({ length: lado * lado }, acaso);
  const camadas = (inicio, vezes) => {
    const v = new Float32Array(lado * lado);
    let peso = 1, total = 0;
    for (let k = 0, n = inicio; k < vezes; k++, n *= 2, peso *= 0.52) {
      total += peso;
      for (let i = 0; i < lado; i++) for (let j = 0; j < lado; j++) {
        const y = (i * n) / lado, x = (j * n) / lado, a = Math.floor(y), b = Math.floor(x);
        let fy = y - a, fx = x - b;
        fy *= fy * (3 - 2 * fy);
        fx *= fx * (3 - 2 * fx);
        const em = (r, c) => branco[((r % n) * 7 + k * 31) % lado * lado + ((c % n) * 5 + k * 17) % lado];
        v[i * lado + j] += peso * ((em(a, b) * (1 - fx) + em(a, b + 1) * fx) * (1 - fy) + (em(a + 1, b) * (1 - fx) + em(a + 1, b + 1) * fx) * fy);
      }
    }
    return v.map((x) => x / total);
  };
  const largo = camadas(4, 5), fino = camadas(32, 3), dados = new Uint8Array(4 * lado * lado);
  for (let k = 0; k < lado * lado; k++) dados.set([255 * branco[k], 255 * largo[k], 255 * fino[k], 255], 4 * k);
  return dados;
}

/** Suaviza o mapa de 16 x 16 para o tamanho pedido (curva B cúbica), só para o desenho. */
function suavizar(mapa, lado) {
  const peso = (x) => { x = Math.abs(x); return x < 1 ? (4 - 6 * x * x + 3 * x ** 3) / 6 : x < 2 ? (2 - x) ** 3 / 6 : 0; };
  const colunas = Array.from({ length: lado }, (_, k) => {
    const c = ((k + 0.5) * LADO) / lado - 0.5, a = Math.floor(c) - 1;
    return [0, 1, 2, 3].map((d) => [Math.min(LADO - 1, Math.max(0, a + d)), peso(c - a - d)]);
  });
  const meio = new Float32Array(LADO * lado), saida = new Uint8Array(lado * lado);
  for (let i = 0; i < LADO; i++) for (let j = 0; j < lado; j++) for (const [c, w] of colunas[j]) meio[i * lado + j] += w * mapa[i * LADO + c];
  for (let i = 0; i < lado; i++) for (let j = 0; j < lado; j++) {
    let s = 0;
    for (const [c, w] of colunas[i]) s += w * meio[c * lado + j];
    saida[i * lado + j] = s;
  }
  return saida;
}

const LISO = 96;

export class Terra {
  constructor(canvas) {
    this.canvas = canvas;
    this.mapa = new Float32Array(LADO * LADO).fill(130);
    this.alvo = this.mapa.slice();
    this.alvoLiso = this.liso = this.mapa.slice(); // sem os riscos, que são desenhados à parte
    this.riscos = [];
    this.culturas = [0, 0];
    this.troca = 1;
    this.camera = { x: 0, y: 0, alt: 4, inclina: 0.9, rumo: 0, foco: 1, sx: 0, sy: 0 };
    this.clima = { chuva: 0, pivo: 0, pixels: 0, foco: 0 };
    this.pincel = { x: 0, y: 0, raio: 0.16, forca: 0, cor: [1, 0.95, 0.8] };
    this.angulo = 0.6;
    this.nitidez = 1;
    this.gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
    if (this.gl && !this.montar()) this.gl = null;
    if (!this.gl) {
      this.plano = document.createElement("canvas");
      canvas.replaceWith(this.plano);
      for (const { name, value } of canvas.attributes) this.plano.setAttribute(name, value);
      this.canvas = this.plano;
      this.ctx = this.plano.getContext("2d");
    }
    this.medir();
  }

  montar() {
    const gl = this.gl, prog = gl.createProgram();
    for (const [tipo, texto] of [[gl.VERTEX_SHADER, VERTICE], [gl.FRAGMENT_SHADER, FRAGMENTO]]) {
      const s = gl.createShader(tipo);
      gl.shaderSource(s, texto);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        console.warn(gl.getShaderInfoLog(s));
        return false;
      }
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const p = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(p);
    gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    const lugar = {};
    this.u = new Proxy(lugar, { get: (o, nome) => (o[nome] ??= gl.getUniformLocation(prog, nome)) });
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const textura = (k, filtro, repete) => {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + k);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filtro === gl.LINEAR && repete ? gl.LINEAR_MIPMAP_LINEAR : filtro);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filtro);
      const borda = repete ? gl.REPEAT : gl.CLAMP_TO_EDGE;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, borda);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, borda);
    };
    textura(0, gl.LINEAR, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, ruidoBase());
    gl.generateMipmap(gl.TEXTURE_2D);
    textura(1, gl.LINEAR);
    textura(2, gl.NEAREST);
    textura(3, gl.LINEAR);
    const tons = new Uint8Array(4 * 256);
    for (let v = 0; v < 256; v++) tons.set([...corDaVegetacao(v), 255], 4 * v);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, tons);
    ["ruido", "liso", "cru", "escala"].forEach((nome, k) => gl.uniform1i(this.u[nome], k));
    return true;
  }

  /** A plantação nova varre o talhão de um lado ao outro. */
  plantar(cultura) {
    if (cultura === this.culturas[1]) return;
    this.culturas = [this.culturas[1], cultura];
    this.troca = 0;
  }

  /** O pincel tocou: metade da mudança aparece já no próximo quadro, o resto vem em seguida. */
  marcar() {
    for (const [de, para] of [[this.mapa, this.alvo], [this.liso, this.alvoLiso]]) for (let k = 0; k < de.length; k++) de[k] += (para[k] - de[k]) * 0.5;
    this.mapaNovo = true;
  }

  medir() {
    const r = this.canvas.getBoundingClientRect();
    this.largura = r.width || innerWidth;
    this.altura = r.height || innerHeight;
    const escala = this.gl ? Math.min(devicePixelRatio || 1, 1.5) * this.nitidez : 0.5;
    this.canvas.width = Math.round(this.largura * escala);
    this.canvas.height = Math.round(this.altura * escala);
    this.escala = escala;
  }

  // ---------- geometria ----------
  eixos() {
    const { inclina, rumo } = this.camera, ci = Math.cos(inclina), si = Math.sin(inclina), cr = Math.cos(rumo), sr = Math.sin(rumo);
    return { frente: [sr * ci, cr * ci, -si], direita: [cr, -sr, 0], cima: [sr * si, cr * si, ci] };
  }

  /** Olha para o meio do talhão: `dist` do olho ao centro, `tamanho` do lado em pixels e o ponto da tela onde ele fica. */
  mirar({ inclina, rumo, dist, tamanho, cx, cy }) {
    Object.assign(this.camera, { inclina, rumo, sx: cx - this.largura / 2, sy: cy - this.altura / 2, foco: (tamanho * dist) / 2 / this.altura });
    const { frente } = this.eixos();
    [this.camera.x, this.camera.y, this.camera.alt] = frente.map((v) => -v * dist);
  }

  /** Ponto da tela (em pixels da página) para o chão. */
  noChao(px, py) {
    const c = this.camera, { frente, direita, cima } = this.eixos(), f = c.foco * this.altura;
    const u = (px - this.largura / 2 - c.sx) / f, v = (this.altura / 2 + c.sy - py) / f;
    const d = [0, 1, 2].map((k) => frente[k] + u * direita[k] + v * cima[k]);
    if (d[2] > -0.004) return null;
    const t = c.alt / -d[2];
    return [c.x + d[0] * t, c.y + d[1] * t];
  }

  /** Ponto do chão para a tela. */
  naTela(x, y) {
    const m = this.matriz([x, y], 1);
    return [m[12] / m[15], m[13] / m[15]];
  }

  /** Matriz CSS que deita um elemento no chão: origem no canto, `s` unidades do terreno por pixel, `giro` em relação ao norte. */
  matriz([ox, oy], s, giro = 0) {
    const c = this.camera, { frente, direita, cima } = this.eixos(), f = c.foco * this.altura;
    const cx = this.largura / 2 + c.sx, cy = this.altura / 2 + c.sy;
    const passar = (v) => {
      const X = v[0] * direita[0] + v[1] * direita[1] + v[2] * direita[2];
      const Y = v[0] * cima[0] + v[1] * cima[1] + v[2] * cima[2];
      const Z = v[0] * frente[0] + v[1] * frente[1] + v[2] * frente[2];
      return [f * X + cx * Z, -f * Y + cy * Z, 0, Z];
    };
    const cg = Math.cos(giro), sg = Math.sin(giro);
    const a = passar([cg * s, -sg * s, 0]), b = passar([-sg * s, -cg * s, 0]), o = passar([ox - c.x, oy - c.y, -c.alt]);
    return [...a, ...b, 0, 0, 1, 0, ...o];
  }

  // ---------- quadro ----------
  /** Um quadro. `dt` em segundos; devolve true enquanto o mapa ainda está mudando. */
  desenhar(tempo, dt) {
    let mudou = this.mapaNovo ?? true;
    const passo = 1 - Math.exp(-dt * 9);
    let resto = 0;
    for (let k = 0; k < this.mapa.length; k++) {
      const d = this.alvo[k] - this.mapa[k];
      if (Math.abs(d) > 0.3) { this.mapa[k] += d * passo; resto = 1; mudou = true; } else this.mapa[k] = this.alvo[k];
    }
    for (let k = 0; k < this.liso.length; k++) {
      const d = this.alvoLiso[k] - this.liso[k];
      this.liso[k] = Math.abs(d) > 0.3 ? this.liso[k] + d * passo : this.alvoLiso[k];
    }
    if (this.troca < 1) { this.troca = Math.min(1, this.troca + dt / 0.9); resto = 1; }
    this.angulo -= dt * 0.22;
    if (this.gl) this.comShader(tempo, mudou);
    else this.semShader();
    this.mapaNovo = false;
    return resto > 0;
  }

  comShader(tempo, mudou) {
    const { gl, u, camera: c, clima, pincel: p, escala: e } = this;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    if (mudou) {
      gl.activeTexture(gl.TEXTURE1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, LISO, LISO, 0, gl.RED, gl.UNSIGNED_BYTE, suavizar(this.liso, LISO));
      gl.activeTexture(gl.TEXTURE2);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, LADO, LADO, 0, gl.RED, gl.UNSIGNED_BYTE, Uint8Array.from(this.mapa));
    }
    gl.uniform2f(u.tela, this.canvas.width, this.canvas.height);
    gl.uniform1f(u.tempo, tempo);
    gl.uniform3f(u.olho, c.x, c.y, c.alt);
    gl.uniform4f(u.giro, c.inclina, c.rumo, c.foco * this.canvas.height, 0);
    gl.uniform2f(u.desvio, c.sx * e, -c.sy * e);
    gl.uniform4f(u.pincel, p.x, p.y, p.raio, p.forca);
    gl.uniform3f(u.corPincel, ...p.cor);
    for (const k of ["chuva", "pivo", "pixels", "foco"]) gl.uniform1f(u[k], clima[k]);
    gl.uniform1f(u.angulo, this.angulo);
    gl.uniform1f(u.troca, this.troca);
    gl.uniform2f(u.culturas, ...this.culturas);
    gl.uniform1f(u.quantos, this.riscos.length);
    this.riscos.forEach((r, k) => gl.uniform4f(gl.getUniformLocation(gl.getParameter(gl.CURRENT_PROGRAM), `riscos[${k}]`), ...r));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  semShader() { // desenho simples, em 2D: a mesma câmera, sem vento, nuvem nem chuva
    const { ctx, pincel: p } = this, atras = (x, y) => this.matriz([x, y], 1)[15] < 0.05, luz = 1 - 0.75 * this.clima.foco;
    const poligono = (cantos, cor) => {
      if (cantos.some((q) => atras(...q))) return;
      ctx.beginPath();
      for (const q of cantos) ctx.lineTo(...this.naTela(...q));
      ctx.fillStyle = `rgb(${cor.map((v) => v * luz + 26 * (1 - luz)).join()})`;
      ctx.fill();
    };
    const caixa = (x, y, w, h, cor) => poligono([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], cor);
    ctx.setTransform(this.escala, 0, 0, this.escala, 0, 0);
    ctx.fillStyle = "#4a2917";
    ctx.fillRect(0, 0, this.largura, this.altura);
    const vizinhos = [[74, 84, 34], [112, 66, 38], [58, 72, 32], [122, 96, 44], [90, 48, 30]];
    for (let i = -4; i <= 4; i++) for (let j = -4; j <= 5; j++) {
      if (i || j) caixa(i * 2.3 - 1.05, j * 2.3 - 1.05, 2.1, 2.1, vizinhos[(((i * 7 + j * 3) % 5) + 5) % 5]);
    }
    caixa(-1.09, -1.09, 2.18, 2.18, [60, 72, 30]);
    const n = 32, liso = suavizar(this.mapa, n), lado = 2 / n;
    for (let l = 0; l < n; l++) for (let c = 0; c < n; c++) {
      const cor = corDaVegetacao(liso[l * n + c]);
      caixa(c * lado - 1, 1 - (l + 1) * lado, lado * 1.06, lado * 1.06, cor);
      caixa(c * lado - 1, 1 - (l + 0.4) * lado, lado * 1.06, lado * 0.3, cor.map((v) => v * 0.86));
    }
    if (p.forca < 0.1) return;
    ctx.beginPath();
    for (let k = 0; k <= 40; k++) ctx.lineTo(...this.naTela(p.x + p.raio * Math.cos(k * 0.157), p.y + p.raio * Math.sin(k * 0.157)));
    ctx.strokeStyle = "#fff3d6";
    ctx.lineWidth = 3;
    ctx.stroke();
  }
}
