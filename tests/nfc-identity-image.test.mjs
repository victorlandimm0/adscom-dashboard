import assert from "node:assert/strict";
import test from "node:test";
import { fitWithin, inspectImage, logoImageLimits, validateLogoImage } from "../src/lib/nfc/identity-image.ts";

// ---------- construtores mínimos de cabeçalho (sem pixels reais: o módulo é o portão ANTES da decodificação) ----------
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const u32be = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16be = (n) => [(n >>> 8) & 255, n & 255];
const u32le = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const u24le = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255];
const ascii = (s) => [...s].map((c) => c.charCodeAt(0));
const chunk = (type, data, crcOk = true) => { const body = [...ascii(type), ...data]; return [...u32be(data.length), ...body, ...u32be(crcOk ? crc32(body) : 0)]; };

function png(width, height, { animated = false, crcOk = true, colorType = 6 } = {}) {
  const ihdr = [...u32be(width), ...u32be(height), 8, colorType, 0, 0, 0];
  return Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, ...chunk("IHDR", ihdr, crcOk),
    ...(animated ? chunk("acTL", [...u32be(2), ...u32be(0)]) : []), ...chunk("IDAT", [0]), ...chunk("IEND", [])]);
}
function jpeg(width, height, { sof = 0xc0, withSof = true } = {}) {
  const app0 = [0xff, 0xe0, ...u16be(16), ...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
  const sofSeg = [0xff, sof, ...u16be(17), 8, ...u16be(height), ...u16be(width), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  return Uint8Array.from([0xff, 0xd8, ...app0, ...(withSof ? sofSeg : []), 0xff, 0xda, ...u16be(12), 3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0, 0, 0xff, 0xd9]);
}
function riff(chunks, { badSize = false } = {}) {
  const body = [...ascii("WEBP"), ...chunks];
  return Uint8Array.from([...ascii("RIFF"), ...u32le(body.length + (badSize ? 100 : 0)), ...body]);
}
const webpChunk = (fourcc, data) => [...ascii(fourcc), ...u32le(data.length), ...data, ...(data.length % 2 ? [0] : [])];
const webpLossy = (w, h) => riff(webpChunk("VP8 ", [0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, ...u16be(0).slice(0, 0), w & 255, (w >> 8) & 0x3f, h & 255, (h >> 8) & 0x3f, 0, 0]));
function webpLossless(w, h) {
  const bits = ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14);
  return riff(webpChunk("VP8L", [0x2f, ...u32le(bits >>> 0), 0, 0]));
}
const webpExtended = (w, h, { animated = false } = {}) => riff([...webpChunk("VP8X", [animated ? 0x02 : 0x10, 0, 0, 0, ...u24le(w - 1), ...u24le(h - 1)]),
  ...(animated ? webpChunk("ANIM", [0, 0, 0, 0, 0, 0]) : webpChunk("VP8L", [0x2f, 0, 0, 0, 0]))]);

test("identifica PNG, JPEG e WebP pelo conteúdo e lê as dimensões", () => {
  assert.deepEqual(inspectImage(png(800, 600)), { ok: true, format: "png", width: 800, height: 600, animated: false });
  assert.deepEqual(inspectImage(jpeg(1024, 768)), { ok: true, format: "jpeg", width: 1024, height: 768, animated: false });
  assert.deepEqual(inspectImage(jpeg(640, 480, { sof: 0xc2 })), { ok: true, format: "jpeg", width: 640, height: 480, animated: false }, "JPEG progressivo");
  assert.deepEqual(inspectImage(webpLossy(320, 200)), { ok: true, format: "webp", width: 320, height: 200, animated: false });
  assert.deepEqual(inspectImage(webpLossless(321, 201)), { ok: true, format: "webp", width: 321, height: 201, animated: false });
  assert.deepEqual(inspectImage(webpExtended(4096, 1)), { ok: true, format: "webp", width: 4096, height: 1, animated: false });
});

test("detecta animação em PNG (APNG) e WebP", () => {
  assert.equal(inspectImage(png(100, 100, { animated: true })).animated, true);
  assert.equal(inspectImage(webpExtended(100, 100, { animated: true })).animated, true);
});

test("recusa SVG, GIF e formatos desconhecidos mesmo com extensão ou tipo enganosos", () => {
  for (const svg of ["<svg xmlns='http://www.w3.org/2000/svg'/>", "  \n<svg/>", "﻿<?xml version='1.0'?><svg/>", "<!DOCTYPE svg><svg/>"]) {
    assert.deepEqual(inspectImage(new TextEncoder().encode(svg)), { ok: false, code: "UNSUPPORTED_FORMAT" }, svg);
  }
  assert.deepEqual(inspectImage(Uint8Array.from([...ascii("GIF89a"), 1, 0, 1, 0, 0, 0, 0])), { ok: false, code: "UNSUPPORTED_FORMAT" });
  assert.deepEqual(inspectImage(Uint8Array.from([...ascii("BM"), 0, 0, 0, 0])), { ok: false, code: "UNSUPPORTED_FORMAT" });
  assert.deepEqual(inspectImage(new Uint8Array(0)), { ok: false, code: "UNSUPPORTED_FORMAT" });
  assert.deepEqual(inspectImage("não são bytes"), { ok: false, code: "UNSUPPORTED_FORMAT" });
});

test("recusa arquivos malformados ou truncados", () => {
  const malformados = {
    "PNG truncado": png(10, 10).slice(0, 20),
    "PNG sem IHDR válido (CRC)": png(10, 10, { crcOk: false }),
    "PNG com tipo de cor inválido": png(10, 10, { colorType: 5 }),
    "PNG com largura zero": png(0, 10),
    "JPEG sem SOF": jpeg(10, 10, { withSof: false }),
    "JPEG truncado": jpeg(10, 10).slice(0, 12),
    "JPEG com altura zero": jpeg(10, 0),
    "WebP com tamanho RIFF inconsistente": riff(webpChunk("VP8L", [0x2f, 0, 0, 0, 0]), { badSize: true }),
    "WebP truncado": webpLossy(10, 10).slice(0, 22),
    "WebP VP8 sem código de início": riff(webpChunk("VP8 ", [0x30, 0x01, 0x00, 0, 0, 0, 10, 0, 10, 0])),
    "WebP VP8L sem assinatura": riff(webpChunk("VP8L", [0x00, 0, 0, 0, 0])),
  };
  for (const [nome, bytes] of Object.entries(malformados)) assert.deepEqual(inspectImage(bytes), { ok: false, code: "MALFORMED" }, nome);
});

test("aplica os limites V1 aprovados do logotipo", () => {
  assert.equal(logoImageLimits.maxBytes, 5 * 1024 * 1024);
  assert.equal(logoImageLimits.maxDimension, 4096);
  assert.equal(logoImageLimits.displayMax, 512);
  assert.deepEqual(validateLogoImage(png(1200, 800)), { ok: true, format: "png", width: 1200, height: 800, display: { width: 512, height: 341 } });
  assert.deepEqual(validateLogoImage(png(4097, 10)), { ok: false, code: "DIMENSIONS_TOO_LARGE" });
  assert.deepEqual(validateLogoImage(jpeg(10, 4097)), { ok: false, code: "DIMENSIONS_TOO_LARGE" });
  assert.deepEqual(validateLogoImage(png(10, 10, { animated: true })), { ok: false, code: "ANIMATED" });
  assert.deepEqual(validateLogoImage(webpExtended(10, 10, { animated: true })), { ok: false, code: "ANIMATED" });
  assert.deepEqual(validateLogoImage(new TextEncoder().encode("<svg/>")), { ok: false, code: "UNSUPPORTED_FORMAT" });
  const grande = new Uint8Array(logoImageLimits.maxBytes + 1); grande.set(png(10, 10));
  assert.deepEqual(validateLogoImage(grande), { ok: false, code: "FILE_TOO_LARGE" }, "tamanho verificado antes de inspecionar");
  const limite = new Uint8Array(logoImageLimits.maxBytes); limite.set(png(4096, 4096));
  assert.equal(validateLogoImage(limite).ok, true, "exatamente no limite de bytes e de dimensões");
});

test("tamanho de exibição proporcional, sem corte e sem ampliar", () => {
  assert.deepEqual(fitWithin(1024, 512, 512), { width: 512, height: 256 });
  assert.deepEqual(fitWithin(512, 1024, 512), { width: 256, height: 512 });
  assert.deepEqual(fitWithin(300, 200, 512), { width: 300, height: 200 });
  assert.deepEqual(fitWithin(4096, 1, 512), { width: 512, height: 1 });
  assert.deepEqual(fitWithin(1, 4096, 512), { width: 1, height: 512 });
  assert.deepEqual(fitWithin(4096, 4096, 512), { width: 512, height: 512 });
  assert.throws(() => fitWithin(0, 10, 512), RangeError);
  assert.throws(() => fitWithin(10, 10, 0), RangeError);
});
