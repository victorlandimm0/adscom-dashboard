// Processamento seguro das imagens de identidade do Menu Digital (capa e foto de perfil), incremento M1.5.
// SOMENTE SERVIDOR (usa o binario nativo do sharp). Trabalha EM MEMORIA: nada e gravado em disco ou no Storage aqui,
// e o arquivo enviado nunca e devolvido nem persistido (decisao 8: descartar o original apos processamento seguro).
// Ordem: tamanho -> formato REAL e cabecalho (identity-image.ts, sem decodificar) -> dimensoes/pixels do cabecalho ->
// decodificacao limitada (limitInputPixels, failOn) -> orientacao EXIF aplicada -> redimensionamento sem ampliar ->
// nova codificacao (remove EXIF/XMP/IPTC e a marca de orientacao) -> hash do conteudo gerado.
// Os LIMITES NAO TEM VALOR PADRAO: sao obrigatorios e vem da configuracao homologada (pendente; ver
// docs/nfc-identidade-schema.md, secao 11). Aqui so ha faixas matematicas e do codificador.
import { createHash } from "node:crypto";
import sharp from "sharp";
import { inspectImage, type IdentityImageFormat } from "./identity-image.ts";

export type IdentityProcessingLimits = {
  maxInputBytes: number;
  maxInputDimension: number;
  maxInputPixels: number;
  masterMaxDimension: number;
  output: { format: IdentityImageFormat; quality: number };
};
export type ProcessedIdentityImage =
  | { ok: true; bytes: Uint8Array; format: IdentityImageFormat; width: number; height: number; sha256: string }
  | { ok: false; code: "FILE_TOO_LARGE" | "UNSUPPORTED_FORMAT" | "MALFORMED" | "ANIMATED" | "DIMENSIONS_TOO_LARGE" | "DECODE_FAILED" };

const isPositiveInteger = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const exactKeys = (v: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));

export function validateProcessingLimits(v: unknown): v is IdentityProcessingLimits {
  if (!isRecord(v) || !exactKeys(v, ["maxInputBytes", "maxInputDimension", "maxInputPixels", "masterMaxDimension", "output"])) return false;
  if (![v.maxInputBytes, v.maxInputDimension, v.maxInputPixels, v.masterMaxDimension].every(isPositiveInteger)) return false;
  const out = v.output;
  return isRecord(out) && exactKeys(out, ["format", "quality"]) && (out.format === "webp" || out.format === "png" || out.format === "jpeg")
    && Number.isInteger(out.quality) && (out.quality as number) >= 1 && (out.quality as number) <= 100;
}

export async function processIdentityImage(input: unknown, limits: IdentityProcessingLimits): Promise<ProcessedIdentityImage> {
  if (!validateProcessingLimits(limits)) throw new TypeError("limites de processamento ausentes ou invalidos");
  if (!(input instanceof Uint8Array)) return { ok: false, code: "UNSUPPORTED_FORMAT" };
  if (input.length > limits.maxInputBytes) return { ok: false, code: "FILE_TOO_LARGE" };
  const header = inspectImage(input);
  if (!header.ok) return { ok: false, code: header.code };
  if (header.animated) return { ok: false, code: "ANIMATED" };
  if (header.width > limits.maxInputDimension || header.height > limits.maxInputDimension
      || header.width * header.height > limits.maxInputPixels) return { ok: false, code: "DIMENSIONS_TOO_LARGE" };

  try {
    // Copia defensiva: o sharp nunca recebe nem devolve o buffer original do chamador.
    const source = Buffer.from(input);
    const decoder = sharp(source, { limitInputPixels: limits.maxInputPixels, failOn: "warning", animated: false, sequentialRead: true });
    const meta = await decoder.metadata();
    // O decodificador precisa concordar com a inspecao do cabecalho (formato e quadro unico).
    if (meta.format !== header.format || (meta.pages ?? 1) !== 1) return { ok: false, code: "MALFORMED" };
    const pipeline = decoder.rotate()
      .resize({ width: limits.masterMaxDimension, height: limits.masterMaxDimension, fit: "inside", withoutEnlargement: true });
    const encoded = limits.output.format === "png"
      ? pipeline.png({ compressionLevel: 9 })
      : limits.output.format === "jpeg"
        ? pipeline.jpeg({ quality: limits.output.quality, mozjpeg: true })
        : pipeline.webp({ quality: limits.output.quality });
    const { data, info } = await encoded.toBuffer({ resolveWithObject: true });
    const bytes = new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    return { ok: true, bytes, format: limits.output.format, width: info.width, height: info.height,
      sha256: createHash("sha256").update(bytes).digest("hex") };
  } catch {
    // Dados corrompidos ou rejeitados pelo decodificador: nenhuma saida parcial.
    return { ok: false, code: "DECODE_FAILED" };
  }
}
