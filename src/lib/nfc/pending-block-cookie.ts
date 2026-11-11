import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { isAnyPendingBlock, type AnyPendingBlock } from "./plate-blocks-flow.ts";

// Pendencia de bloqueio/desbloqueio com resultado UNKNOWN, protegida por AES-256-GCM.
// O cookie e apenas conveniencia de reconciliacao: NUNCA autoriza nada. O banco continua
// decidindo autorizacao, idempotencia (motivo normalizado no hash) e consistencia.
// Este modulo nao registra logs: chave, motivo e conteudo decifrado nunca sao impressos.

export const pendingBlockCookie = "adscom_nfc_pending_block";
export const pendingBlockMaxAgeSeconds = 900;
// Tolerancia para relogios ligeiramente divergentes entre instancias do servidor.
export const pendingFutureToleranceMs = 30_000;

const version = "v1";
// Dados associados autenticados: vinculam o conteudo a esta finalidade e versao.
const associatedData = Buffer.from("adscom-nfc-pending-block:v1", "utf8");
const nonceBytes = 12;
const tagBytes = 16;
// F9: limite do VALOR cifrado (cerca de 3.890 bytes com nome e atributos, abaixo dos 4.096 garantidos
// pela RFC 6265). Verificado apos a cifragem; acima dele nada e gravado (reconciliacao manual).
export const pendingCookieMaxValueLength = 3800;
const maxCookieLength = pendingCookieMaxValueLength;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type SealedPendingBlock = AnyPendingBlock & { userId: string; issuedAt: number };
export type OpenedPendingBlock =
  | { status: "VALID"; pending: SealedPendingBlock }
  | { status: "INVALID" | "EXPIRED" | "FUTURE" | "OTHER_USER" };

// Chave: exatamente 32 bytes aleatorios em Base64URL sem padding (43 caracteres), forma canonica.
// Gerar com: node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
// Ausente/invalida => null: a recuperacao automatica fica indisponivel (sem chave padrao).
export function readPendingCookieKey(raw: string | undefined = process.env.NFC_PENDING_COOKIE_SECRET): Buffer | null {
  if (typeof raw !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(raw)) return null;
  const key = Buffer.from(raw, "base64url");
  if (key.length !== 32 || key.toString("base64url") !== raw) return null;
  if (key.every((byte) => byte === key[0])) return null; // recusa chaves triviais (todos os bytes iguais)
  return key;
}

function isSealedPendingBlock(value: unknown): value is SealedPendingBlock {
  if (!isAnyPendingBlock(value)) return false;
  const v = value as Record<string, unknown>;
  return typeof v.userId === "string" && uuidPattern.test(v.userId)
    && typeof v.issuedAt === "number" && Number.isSafeInteger(v.issuedAt) && v.issuedAt > 0;
}

// Cifra com nonce aleatorio de 96 bits por operacao. Formato: "v1." + base64url(nonce | cifra | tag).
// Copia somente os campos conhecidos de cada tipo de pendencia (nada extra e cifrado).
function pick(pending: AnyPendingBlock): AnyPendingBlock {
  if ("target" in pending) {
    return { target: "DESTINATION", operation: pending.operation, organizationId: pending.organizationId, destinationUrl: pending.destinationUrl,
      expectedBlockId: pending.expectedBlockId, idempotencyKey: pending.idempotencyKey, reason: pending.reason };
  }
  return { operation: pending.operation, organizationId: pending.organizationId, plateId: pending.plateId,
    expectedBlockId: pending.expectedBlockId, idempotencyKey: pending.idempotencyKey, reason: pending.reason };
}

export function sealPendingBlock(pending: AnyPendingBlock, userId: string, now: number, key: Buffer): string {
  const payload = { ...pick(pending), userId, issuedAt: now } as SealedPendingBlock;
  if (key.length !== 32 || !isSealedPendingBlock(payload)) throw new Error("invalid pending block");
  const nonce = randomBytes(nonceBytes);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: tagBytes });
  cipher.setAAD(associatedData);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  return `${version}.${Buffer.concat([nonce, encrypted, cipher.getAuthTag()]).toString("base64url")}`;
}

// Ordem: autenticidade (GCM) -> conteudo -> identidade -> data futura -> idade maxima.
// Qualquer falha devolve um status sem detalhes; quem chama apaga o cookie.
export function openPendingBlock(value: string, key: Buffer, userId: string, now: number): OpenedPendingBlock {
  if (key.length !== 32 || typeof value !== "string" || value.length > maxCookieLength
    || !value.startsWith(`${version}.`) || !/^[A-Za-z0-9_-]+$/.test(value.slice(version.length + 1))) return { status: "INVALID" };
  const raw = Buffer.from(value.slice(version.length + 1), "base64url");
  if (raw.length <= nonceBytes + tagBytes) return { status: "INVALID" };
  let parsed: unknown;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, nonceBytes), { authTagLength: tagBytes });
    decipher.setAAD(associatedData);
    decipher.setAuthTag(raw.subarray(raw.length - tagBytes));
    const plain = Buffer.concat([decipher.update(raw.subarray(nonceBytes, raw.length - tagBytes)), decipher.final()]);
    parsed = JSON.parse(plain.toString("utf8"));
  } catch {
    return { status: "INVALID" }; // adulterado, chave diferente ou conteudo ilegivel
  }
  if (!isSealedPendingBlock(parsed)) return { status: "INVALID" };
  if (parsed.userId !== userId) return { status: "OTHER_USER" };
  if (parsed.issuedAt > now + pendingFutureToleranceMs) return { status: "FUTURE" };
  if (now - parsed.issuedAt > pendingBlockMaxAgeSeconds * 1000) return { status: "EXPIRED" };
  return { status: "VALID", pending: { ...pick(parsed), userId: parsed.userId, issuedAt: parsed.issuedAt } as SealedPendingBlock };
}

// Cifra e devolve o valor somente se couber no limite (F9); null = nao gravar (reconciliacao manual).
// Nunca trunca nem grava valor incompleto.
export function sealPendingBlockWithinLimit(pending: AnyPendingBlock, userId: string, now: number, key: Buffer): string | null {
  const sealed = sealPendingBlock(pending, userId, now, key);
  return sealed.length <= pendingCookieMaxValueLength ? sealed : null;
}

// Pendencia utilizavel pelo usuario informado, agora (chave do ambiente e relogio do servidor).
export function currentPendingBlock(raw: string | undefined, userId: string): SealedPendingBlock | null {
  const key = readPendingCookieKey();
  if (!key || raw === undefined) return null;
  const opened = openPendingBlock(raw, key, userId, Date.now());
  return opened.status === "VALID" ? opened.pending : null;
}

// Atributos do cookie. A exclusao usa o MESMO caminho (/admin) e atributos da criacao.
export function pendingCookieOptions() {
  return { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict" as const, path: "/admin", maxAge: pendingBlockMaxAgeSeconds };
}
export function clearedPendingCookieOptions() {
  // Max-Age=0 e Expires no passado: a exclusao vale mesmo se um dos atributos for descartado.
  return { ...pendingCookieOptions(), maxAge: 0, expires: new Date(0) };
}
