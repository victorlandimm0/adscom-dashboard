import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import sharp from "sharp";
import { processIdentityImage, validateProcessingLimits } from "../src/lib/nfc/identity-processing.ts";

// Processamento seguro de imagens de identidade (M1.5). Os limites NÃO têm valor padrão no código: os valores
// abaixo são SÓ de teste. Os limites de produto continuam pendentes (docs/nfc-identidade-schema.md, seção 11).
const limites = {
  maxInputBytes: 2 * 1024 * 1024, maxInputDimension: 4000, maxInputPixels: 8_000_000, masterMaxDimension: 1024,
  output: { format: "webp", quality: 80 },
};
const foto = (w, h, extra = {}) => sharp({ create: { width: w, height: h, channels: extra.alpha ? 4 : 3,
  background: extra.alpha ? { r: 200, g: 120, b: 40, alpha: 0.5 } : { r: 200, g: 120, b: 40 } } });
const bytes = async (img) => new Uint8Array(await img.toBuffer());

test("limites: obrigatórios e só com faixas matemáticas/do codificador (sem valor padrão de produto)", async () => {
  assert.equal(validateProcessingLimits(limites), true);
  for (const ruim of [undefined, null, {}, { ...limites, maxInputBytes: 0 }, { ...limites, maxInputDimension: 1.5 },
    { ...limites, maxInputPixels: -1 }, { ...limites, masterMaxDimension: Infinity }, { ...limites, output: { format: "gif", quality: 80 } },
    { ...limites, output: { format: "webp", quality: 0 } }, { ...limites, output: { format: "webp", quality: 101 } }, { ...limites, extra: 1 }]) {
    assert.equal(validateProcessingLimits(ruim), false, JSON.stringify(ruim));
  }
  await assert.rejects(processIdentityImage(await bytes(foto(10, 10).png()), undefined), TypeError, "sem limites é erro de programação");
});

test("recusas ANTES de decodificar: tamanho, formato real, malformado, animado e dimensões do cabeçalho", async () => {
  const grande = new Uint8Array(limites.maxInputBytes + 1);
  assert.deepEqual(await processIdentityImage(grande, limites), { ok: false, code: "FILE_TOO_LARGE" });
  assert.deepEqual(await processIdentityImage(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"), limites), { ok: false, code: "UNSUPPORTED_FORMAT" });
  assert.deepEqual(await processIdentityImage(await bytes(foto(20, 20).gif()), limites), { ok: false, code: "UNSUPPORTED_FORMAT" });
  const jpeg = await bytes(foto(800, 600).jpeg());
  assert.deepEqual(await processIdentityImage(jpeg.subarray(0, 40), limites), { ok: false, code: "MALFORMED" });
  // WebP animado real: GIF de 2 quadros convertido com animated:true (o join direto para WebP sai com 1 quadro).
  const quadro = (cor) => sharp({ create: { width: 32, height: 32, channels: 3, background: cor } }).png().toBuffer();
  const gif2 = await sharp([await quadro("#c84"), await quadro("#48c")], { join: { animated: true } }).gif().toBuffer(); // quadros DIFERENTES
  const animado = await bytes(sharp(gif2, { animated: true }).webp({ loop: 0 }));
  assert.equal((await sharp(Buffer.from(animado)).metadata()).pages, 2, "fixture realmente animada");
  assert.deepEqual(await processIdentityImage(animado, limites), { ok: false, code: "ANIMATED" });
  assert.deepEqual(await processIdentityImage(await bytes(foto(4001, 10).png()), limites), { ok: false, code: "DIMENSIONS_TOO_LARGE" });
  assert.deepEqual(await processIdentityImage(await bytes(foto(3000, 3000).png({ compressionLevel: 9 })), limites), { ok: false, code: "DIMENSIONS_TOO_LARGE" },
    "total de pixels acima do limite (9 MP > 8 MP), mesmo com cada lado permitido");
});

test("arquivo com cabeçalho válido e dados corrompidos falha na decodificação, sem gerar saída", async () => {
  const jpeg = await bytes(foto(800, 600).jpeg({ quality: 90 }));
  const truncado = jpeg.subarray(0, Math.floor(jpeg.length * 0.6));
  assert.deepEqual(await processIdentityImage(truncado, limites), { ok: false, code: "DECODE_FAILED" });
});

test("orientação aplicada e metadados removidos (EXIF, XMP, IPTC, orientação)", async () => {
  const comExif = await bytes(foto(1200, 800).withMetadata({ orientation: 6, exif: { IFD0: { Artist: "Fulano", Copyright: "privado" } } }).jpeg());
  const antes = await sharp(comExif).metadata();
  assert.equal(antes.orientation, 6); assert.ok(antes.exif);
  const r = await processIdentityImage(comExif, limites);
  assert.equal(r.ok, true);
  const depois = await sharp(Buffer.from(r.bytes)).metadata();
  assert.deepEqual([r.width, r.height], [683, 1024], "girado 90° (retrato) e limitado ao lado maior da mestre");
  assert.deepEqual([depois.width, depois.height], [683, 1024]);
  assert.equal(depois.format, "webp");
  assert.equal(depois.exif, undefined); assert.equal(depois.xmp, undefined); assert.equal(depois.iptc, undefined);
  assert.equal(depois.orientation, undefined);
});

test("saída otimizada: formato configurado, sem ampliar, transparência preservada e hash do conteúdo gerado", async () => {
  const pequena = await processIdentityImage(await bytes(foto(300, 200).jpeg()), limites);
  assert.equal(pequena.ok, true);
  assert.deepEqual([pequena.width, pequena.height, pequena.format], [300, 200, "webp"], "imagem menor que a mestre não é ampliada");
  assert.equal(pequena.sha256, createHash("sha256").update(pequena.bytes).digest("hex"));
  const alfa = await processIdentityImage(await bytes(foto(400, 400, { alpha: true }).png()), limites);
  assert.equal(alfa.ok, true);
  assert.equal((await sharp(Buffer.from(alfa.bytes)).metadata()).hasAlpha, true);
  const png = await processIdentityImage(await bytes(foto(400, 400).webp()), { ...limites, output: { format: "png", quality: 100 } });
  assert.equal(png.format, "png");
  assert.equal((await sharp(Buffer.from(png.bytes)).metadata()).format, "png");
  // determinístico: mesma entrada e mesmos limites → mesmo conteúdo (base para nome por hash)
  const a = await processIdentityImage(await bytes(foto(500, 500).jpeg()), limites), b = await processIdentityImage(await bytes(foto(500, 500).jpeg()), limites);
  assert.equal(a.sha256, b.sha256);
});

test("a entrada nunca é devolvida: a saída é sempre uma nova codificação", async () => {
  const original = await bytes(foto(200, 200).webp({ quality: 80 }));
  const r = await processIdentityImage(original, limites);
  assert.equal(r.ok, true);
  assert.notEqual(r.bytes.buffer, original.buffer, "bytes de saída não reutilizam o buffer de entrada");
  assert.deepEqual(Object.keys(r).sort(), ["bytes", "format", "height", "ok", "sha256", "width"], "resultado só com a mestre processada");
});
