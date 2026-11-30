// Direcao "Chegada", etapa 4: "cor do lugar". Funcoes PURAS (sem IO): escolher a cor marcante de uma imagem ja
// publicada (pixels RGBA) e derivar dela uma paleta com contraste garantido para cada tema. Sem campo novo no banco:
// a cor e recalculada a partir da propria imagem publicada (ver place-color-server.ts).
export type Rgb = { r: number; g: number; b: number };
export type ThemePalette = { accent: string; onAccent: string; accentInk: string };

const hexPattern = /^#[0-9A-F]{6}$/;
export const isHexColor = (value: unknown): value is string => typeof value === "string" && hexPattern.test(value);
export const toHex = ({ r, g, b }: Rgb) => "#" + [r, g, b].map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("").toUpperCase();
export const fromHex = (hex: string): Rgb => ({ r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16) });

function toHsl({ r, g, b }: Rgb) {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B), min = Math.min(R, G, B), l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === R ? ((G - B) / d + (G < B ? 6 : 0)) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return { h: h * 60, s, l };
}
function fromHsl(h: number, s: number, l: number): Rgb {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return { r: f(0) * 255, g: f(8) * 255, b: f(4) * 255 };
}

// Contraste WCAG 2.x.
function luminance({ r, g, b }: Rgb) {
  const c = (v: number) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
}
export function contrast(a: string, b: string): number {
  const [la, lb] = [luminance(fromHex(a)), luminance(fromHex(b))];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// Cor marcante: pixels opacos e saturados (ignora brancos, pretos e cinzas), agrupados por matiz em 24 faixas; vence a
// faixa com maior peso (saturacao x distancia dos extremos), desde que cubra >= 3% da area opaca. Senao: null.
export function dominantVividColor(pixels: Uint8Array | Uint8ClampedArray, channels = 4): string | null {
  const bins = Array.from({ length: 24 }, () => ({ w: 0, n: 0, r: 0, g: 0, b: 0 }));
  let opaque = 0;
  for (let i = 0; i + channels - 1 < pixels.length; i += channels) {
    if (channels === 4 && pixels[i + 3] < 200) continue;
    opaque++;
    const rgb = { r: pixels[i], g: pixels[i + 1], b: pixels[i + 2] };
    const { h, s, l } = toHsl(rgb);
    if (s < 0.28 || l < 0.12 || l > 0.9) continue;
    const w = s * (1 - Math.abs(l - 0.5) * 1.2);
    const bin = bins[Math.floor(h / 15) % 24];
    bin.w += w; bin.n++; bin.r += rgb.r * w; bin.g += rgb.g * w; bin.b += rgb.b * w;
  }
  if (!opaque) return null;
  const best = bins.reduce((a, b) => (b.w > a.w ? b : a));
  if (best.n < opaque * 0.03 || best.w <= 0) return null;
  return toHex({ r: best.r / best.w, g: best.g / best.w, b: best.b / best.w });
}

// Ajusta somente a luminosidade (matiz e saturacao preservados) ate atingir o contraste pedido.
function adjust(hex: string, against: string, target: number, direction: "darker" | "lighter"): string {
  const { h, s, l } = toHsl(fromHex(hex));
  let current = hex;
  for (let lightness = l, step = 0; step < 60 && contrast(current, against) < target; step++) {
    lightness = direction === "darker" ? Math.max(0, lightness - 0.02) : Math.min(1, lightness + 0.02);
    current = toHex(fromHsl(h, s, lightness));
  }
  return current;
}

const midnight = "#030407", white = "#FFFFFF";
// Paleta por tema: o fundo da acao-heroi e o texto sobre ele (>= 4.5:1, texto) e a "tinta" do acento sobre a folha e os
// blocos (>= 3.5:1, icones e bordas: acima do minimo de 3:1 para elementos graficos).
export function placePalette(hex: string, theme: "light" | "dark"): ThemePalette {
  // A cor da marca e respeitada (matiz e saturacao intactos); so extremos de luminosidade (quase branco/quase preto)
  // sao trazidos para uma faixa visivel num bloco. Ajustes adicionais so quando o contraste exige (abaixo).
  const { h, s, l } = toHsl(fromHex(hex));
  // Idempotente: cor ja dentro da faixa e mantida exatamente (sem ida e volta por HSL), entao salvar de novo nao muda nada.
  let accent = l >= 0.22 && l <= 0.72 ? hex : toHex(fromHsl(h, s, Math.min(Math.max(l, 0.22), 0.72)));
  let onAccent = contrast(accent, white) >= contrast(accent, midnight) ? white : midnight;
  if (contrast(accent, onAccent) < 4.5) {
    accent = onAccent === white ? adjust(accent, white, 4.5, "darker") : adjust(accent, midnight, 4.5, "lighter");
    onAccent = contrast(accent, white) >= 4.5 ? white : midnight;
  }
  const accentInk = theme === "light" ? adjust(accent, "#F7F7F4", 3.5, "darker") : adjust(accent, "#161921", 3.5, "lighter");
  return { accent, onAccent, accentInk };
}

// Bloco CSS por resposta (hash na CSP): sobrescreve os tokens do tema publicado. Somente cores ja validadas.
export function placeColorCss(hex: string, theme: "light" | "dark"): string {
  if (!isHexColor(hex)) return "";
  const p = placePalette(hex, theme);
  return `body.${theme}{--accent:${p.accent};--on-accent:${p.onAccent};--accent-ink:${p.accentInk};--focus:${p.accentInk}}`;
}

// ===== Cor do menu confirmada e congelada na publicacao (solucao aprovada em 24/11/2026) =====
// Trio final gravado no rascunho e copiado para a publicacao imutavel. Mesma regra de nfc_private.is_menu_accent:
// formato #RRGGBB maiusculo, texto da acao-heroi >= 4.5:1 e tinta >= 3.5:1 sobre a folha do tema.
export type MenuAccent = { color: string; onColor: string; inkColor: string };
export const menuSheet = (theme: "LIGHT" | "DARK") => (theme === "LIGHT" ? "#F7F7F4" : "#161921");
export function isMenuAccentFor(value: unknown, theme: "LIGHT" | "DARK"): value is MenuAccent {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  if (Object.keys(v).sort().join(",") !== "color,inkColor,onColor") return false;
  if (!isHexColor(v.color) || !isHexColor(v.onColor) || !isHexColor(v.inkColor)) return false;
  return contrast(v.color, v.onColor) >= 4.5 - 1e-9 && contrast(v.inkColor, menuSheet(theme)) >= 3.5 - 1e-9;
}
// A partir da cor escolhida (sugestao da foto ou personalizada), o trio para o tema do rascunho.
export function menuAccentFrom(base: string, theme: "LIGHT" | "DARK"): MenuAccent | null {
  const hex = typeof base === "string" ? base.trim().toUpperCase() : "";
  if (!isHexColor(hex)) return null;
  const p = placePalette(hex, theme === "DARK" ? "dark" : "light");
  const accent = { color: p.accent, onColor: p.onAccent, inkColor: p.accentInk };
  return isMenuAccentFor(accent, theme) ? accent : null;
}
// Tokens do tema publicado (bloco CSS por resposta, hash na CSP); trio invalido => "" (Cobalt ADSCOM).
export function menuAccentCss(accent: unknown, theme: "LIGHT" | "DARK"): string {
  if (!isMenuAccentFor(accent, theme)) return "";
  const t = theme === "DARK" ? "dark" : "light";
  return `body.${t}{--accent:${accent.color};--on-accent:${accent.onColor};--accent-ink:${accent.inkColor};--focus:${accent.inkColor}}`;
}
