// Imagens de identidade do Menu Digital (logotipo; base reutilizável para futuras imagens aprovadas).
// Portão de entrada SOMENTE de leitura de bytes, sem dependências e sem rede: identifica o formato REAL pelo
// conteúdo (nunca pela extensão ou pelo tipo declarado), lê as dimensões do cabeçalho, recusa malformados e
// aplica os limites V1 aprovados em docs/nfc-produto.md ("Logotipo e identidade visual").
// NÃO decodifica pixels nem reprocessa: decodificação completa, nova codificação (que descarta metadados),
// Storage, referência imutável e entrega pública continuam pendentes de comprovação operacional.

export type IdentityImageFormat = "png" | "jpeg" | "webp";
export type ImageInspection =
  | { ok: true; format: IdentityImageFormat; width: number; height: number; animated: boolean }
  | { ok: false; code: "UNSUPPORTED_FORMAT" | "MALFORMED" };
export type LogoValidation =
  | { ok: true; format: IdentityImageFormat; width: number; height: number; display: { width: number; height: number } }
  | { ok: false; code: "UNSUPPORTED_FORMAT" | "MALFORMED" | "FILE_TOO_LARGE" | "DIMENSIONS_TOO_LARGE" | "ANIMATED" };

// Limites V1 aprovados do logotipo. "5 MB" interpretado como 5 MiB (5 × 1024 × 1024 bytes).
export const logoImageLimits = { maxBytes: 5 * 1024 * 1024, maxDimension: 4096, displayMax: 512 } as const;

const UNSUPPORTED = { ok: false, code: "UNSUPPORTED_FORMAT" } as const;
const MALFORMED = { ok: false, code: "MALFORMED" } as const;

const startsWith = (b: Uint8Array, sig: readonly number[], at = 0) => b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);
const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u32be = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const u24le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const u32le = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
const validDims = (w: number, h: number) => Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0;

let crcTable: Uint32Array | null = null;
function crc32(b: Uint8Array, start: number, end: number): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
  }
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];
const PNG_BIT_DEPTHS: Record<number, readonly number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };

function inspectPng(b: Uint8Array): ImageInspection {
  // IHDR obrigatório como 1º chunk, com 13 bytes e CRC correto.
  if (b.length < 33 || u32be(b, 8) !== 13 || !startsWith(b, ascii("IHDR"), 12)) return MALFORMED;
  if (crc32(b, 12, 29) !== u32be(b, 29)) return MALFORMED;
  const width = u32be(b, 16), height = u32be(b, 20), depth = b[24], color = b[25];
  if (!validDims(width, height) || width > 0x7fffffff || height > 0x7fffffff) return MALFORMED;
  if (!PNG_BIT_DEPTHS[color]?.includes(depth) || b[26] !== 0 || b[27] !== 0 || b[28] > 1) return MALFORMED;
  // Percorre os chunks até o IDAT; acTL antes dele indica APNG (animado).
  let animated = false;
  for (let i = 33; ; ) {
    if (i + 12 > b.length) return MALFORMED;
    const len = u32be(b, i), type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
    if (len > 0x7fffffff || i + 12 + len > b.length) return MALFORMED;
    if (type === "acTL") animated = true;
    if (type === "IDAT") return { ok: true, format: "png", width, height, animated };
    if (type === "IEND") return MALFORMED;
    i += 12 + len;
  }
}

function inspectJpeg(b: Uint8Array): ImageInspection {
  for (let i = 2; ; ) {
    if (i >= b.length || b[i] !== 0xff) return MALFORMED;
    while (i < b.length && b[i] === 0xff) i++; // bytes de preenchimento
    if (i >= b.length) return MALFORMED;
    const marker = b[i++];
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue; // marcadores sem comprimento
    if (marker === 0xd9 || marker === 0xda) return MALFORMED; // fim ou dados antes do quadro (SOF)
    if (i + 2 > b.length) return MALFORMED;
    const len = u16be(b, i);
    if (len < 2 || i + len > b.length) return MALFORMED;
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      if (len < 8) return MALFORMED;
      const height = u16be(b, i + 3), width = u16be(b, i + 5);
      return validDims(width, height) ? { ok: true, format: "jpeg", width, height, animated: false } : MALFORMED;
    }
    i += len;
  }
}

function inspectWebp(b: Uint8Array): ImageInspection {
  // Tamanho RIFF deve corresponder EXATAMENTE ao arquivo (sem dados anexados escondidos).
  if (b.length < 20 || u32le(b, 4) + 8 !== b.length) return MALFORMED;
  const fourcc = String.fromCharCode(b[12], b[13], b[14], b[15]), size = u32le(b, 16), d = 20;
  if (d + size > b.length) return MALFORMED;
  if (fourcc === "VP8 ") {
    if (size < 10 || !startsWith(b, [0x9d, 0x01, 0x2a], d + 3)) return MALFORMED;
    const width = (b[d + 6] | (b[d + 7] << 8)) & 0x3fff, height = (b[d + 8] | (b[d + 9] << 8)) & 0x3fff;
    return validDims(width, height) ? { ok: true, format: "webp", width, height, animated: false } : MALFORMED;
  }
  if (fourcc === "VP8L") {
    if (size < 5 || b[d] !== 0x2f) return MALFORMED;
    const bits = u32le(b, d + 1);
    if (bits >>> 29 !== 0) return MALFORMED; // versão deve ser 0
    return { ok: true, format: "webp", width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, animated: false };
  }
  if (fourcc === "VP8X") {
    if (size < 10) return MALFORMED;
    let animated = (b[d] & 0x02) !== 0;
    for (let i = d + size + (size % 2); i + 8 <= b.length; ) { // procura também o chunk ANIM
      const id = String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]), len = u32le(b, i + 4);
      if (i + 8 + len > b.length) return MALFORMED;
      if (id === "ANIM" || id === "ANMF") animated = true;
      i += 8 + len + (len % 2);
    }
    return { ok: true, format: "webp", width: u24le(b, d + 4) + 1, height: u24le(b, d + 7) + 1, animated };
  }
  return MALFORMED;
}

export function inspectImage(bytes: unknown): ImageInspection {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) return UNSUPPORTED;
  if (startsWith(bytes, PNG_SIG)) return inspectPng(bytes);
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return inspectJpeg(bytes);
  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) return inspectWebp(bytes);
  // SVG, GIF, BMP, HEIC e qualquer outro conteúdo: fora do conjunto aprovado.
  return UNSUPPORTED;
}

// Tamanho de exibição proporcional dentro de max × max, sem corte, sem distorção e sem ampliar.
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  if (!validDims(width, height) || !Number.isInteger(max) || max <= 0) throw new RangeError("dimensões inválidas");
  if (width <= max && height <= max) return { width, height };
  const scale = max / Math.max(width, height);
  return { width: Math.min(max, Math.max(1, Math.round(width * scale))), height: Math.min(max, Math.max(1, Math.round(height * scale))) };
}

// Validação do logotipo com os limites V1. O tamanho em bytes é verificado ANTES de inspecionar o conteúdo.
// Animação é recusada: GIF animado está vetado na decisão; APNG e WebP animado recebem a mesma regra
// (interpretação conservadora registrada como pendente de confirmação).
export function validateLogoImage(bytes: unknown): LogoValidation {
  if (!(bytes instanceof Uint8Array)) return UNSUPPORTED;
  if (bytes.length > logoImageLimits.maxBytes) return { ok: false, code: "FILE_TOO_LARGE" };
  const info = inspectImage(bytes);
  if (!info.ok) return info;
  if (info.width > logoImageLimits.maxDimension || info.height > logoImageLimits.maxDimension) return { ok: false, code: "DIMENSIONS_TOO_LARGE" };
  if (info.animated) return { ok: false, code: "ANIMATED" };
  return { ok: true, format: info.format, width: info.width, height: info.height, display: fitWithin(info.width, info.height, logoImageLimits.displayMax) };
}
