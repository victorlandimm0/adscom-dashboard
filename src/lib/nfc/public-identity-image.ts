// Entrega PUBLICA da imagem de identidade do menu (M3.1). SOMENTE SERVIDOR.
// /p/{codigo}/imagem/{perfil|capa}-{versao}.webp. A cada pedido (inclusive 304): o banco autoriza pela publicacao VIGENTE
// de placa ativa e desbloqueada (nfc_private.resolve_plate_identity_image, executor do resolvedor) e devolve o caminho
// SO ao servidor; a identidade LEITORA baixa o objeto do bucket privado; o conteudo e conferido pelo sha256 registrado.
// Sem IDs, caminhos ou credenciais na resposta; erros neutros (404/503 sem corpo); sem cache compartilhado.
import { createHash } from "node:crypto";
import { isPublicCode } from "./public-resolver.ts";

export type IdentityImagePart = "PROFILE" | "COVER";
export type ResolvedIdentityImage = { object: string; format: "webp"; sha256: string };
export type ImageResolution = { status: "OK"; image: ResolvedIdentityImage } | { status: "NONE" } | { status: "ERROR" };
export type IdentityImageDeps = {
  resolve(code: string, part: IdentityImagePart, version: string): Promise<ImageResolution>;
  read(object: string): Promise<Uint8Array | null>;
};
export type IdentityImageRequest = { code: string; file: string; method: "GET" | "HEAD"; ifNoneMatch: string | null };

const filePattern = /^(perfil|capa)-([0-9a-f]{16})\.webp$/;
export function parseImageFile(file: unknown): { part: IdentityImagePart; version: string } | null {
  if (typeof file !== "string") return null;
  const match = filePattern.exec(file);
  return match ? { part: match[1] === "perfil" ? "PROFILE" : "COVER", version: match[2] } : null;
}

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const objectPattern = new RegExp(`^${uuid}/${uuid}/master\\.webp$`);
// Mesmo contrato da funcao do banco; qualquer desvio e falha (nunca entrega algo inesperado).
export function readResolvedImage(value: unknown, version: string): ResolvedIdentityImage | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (Object.keys(v).sort().join(",") !== "format,object,sha256") return null;
  if (typeof v.object !== "string" || !objectPattern.test(v.object) || v.format !== "webp"
    || typeof v.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(v.sha256) || !v.sha256.startsWith(version)) return null;
  return { object: v.object, format: "webp", sha256: v.sha256 };
}

// If-None-Match (RFC 9110): "*" ou lista de etiquetas; comparacao fraca (W/ ignorado) basta para 304.
export function etagMatches(header: string | null, etag: string): boolean {
  if (!header) return false;
  if (header.trim() === "*") return true;
  return header.split(",").map((t) => t.trim().replace(/^W\//, "")).includes(etag);
}

const restrictive = {
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; sandbox",
} as const;
// Sem cache compartilhado; o navegador SEMPRE revalida (revogacao imediata a cada uso).
const cacheable = "private, no-cache, must-revalidate";
const neutral = (status: 404 | 503) => new Response(null, { status, headers: { ...restrictive, "Cache-Control": "no-store" } });

export async function serveIdentityImage(deps: IdentityImageDeps, request: IdentityImageRequest): Promise<Response> {
  const parsed = parseImageFile(request.file);
  // Malformado: 404 neutro sem tocar no banco.
  if (!isPublicCode(request.code) || !parsed) return neutral(404);
  let resolution: ImageResolution;
  try {
    resolution = await deps.resolve(request.code, parsed.part, parsed.version);
  } catch {
    return neutral(503);
  }
  if (resolution.status === "ERROR") return neutral(503);
  if (resolution.status !== "OK") return neutral(404);
  const etag = `"${parsed.version}"`;
  const headers = { ...restrictive, "Cache-Control": cacheable, ETag: etag };
  // 304 somente DEPOIS da autorizacao acima; nenhum acesso ao Storage.
  if (etagMatches(request.ifNoneMatch, etag)) return new Response(null, { status: 304, headers });
  let bytes: Uint8Array | null;
  try {
    bytes = await deps.read(resolution.image.object);
  } catch {
    bytes = null;
  }
  if (!bytes) {
    // A leitora so le objetos da publicacao VIGENTE: uma republicacao entre a autorizacao e a leitura faz a leitura falhar.
    // Reautoriza: revogado agora => 404 neutro; ainda autorizado => falha real do Storage => 503 neutro.
    try {
      if ((await deps.resolve(request.code, parsed.part, parsed.version)).status === "NONE") return neutral(404);
    } catch {
      // segue como falha
    }
    return neutral(503);
  }
  // Integridade: o conteudo servido e exatamente o registrado na publicacao.
  if (createHash("sha256").update(bytes).digest("hex") !== resolution.image.sha256) return neutral(503);
  const body = Buffer.from(bytes);
  return new Response(request.method === "HEAD" ? null : body, { status: 200, headers: {
    ...headers, "Content-Type": "image/webp", "Content-Length": String(body.byteLength) } });
}
