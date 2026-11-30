// Node/server-only: sem IO, ambiente implicito, logs ou chaves padrao.
// node:crypto nao e compativel com o bundle cliente; a guarda tambem recusa
// execucao em ambiente de navegador. Nao importa a chave dos cookies/backups.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

if (typeof window !== "undefined") throw new Error("PIX_SERVER_ONLY");

export const pixCryptoMaxBytes = 4096;
export type PixCryptoContext = Readonly<{
  environment: string;
  // 08F.3: o mesmo chaveiro cifra o Wi-Fi com finalidade propria (envelopes nao se cruzam).
  purpose: "pix-data" | "wifi-data";
  organizationId: string;
  locationId: string;
  recordId: string;
  revision: number;
}>;
export type PixCryptoEnvelope = Readonly<{
  version: 1;
  keyId: string;
  nonce: string;
  ciphertext: string;
  tag: string;
}>;
export type PixKeyring = Readonly<{ activeKeyId: string; keys: ReadonlyMap<string, Uint8Array> }>;
export class PixCryptoError extends Error {
  readonly code: "KEYRING_INVALID" | "CONTEXT_INVALID" | "ENCRYPT_FAILED" | "DECRYPT_FAILED";
  constructor(code: PixCryptoError["code"]) {
    super(code);
    this.name = "PixCryptoError";
    this.code = code;
  }
}

const idPattern = /^[a-zA-Z0-9_-]{1,64}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function exactFields(value: unknown, fields: string): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    && Object.keys(value).sort().join(",") === fields;
}
function aad(context: PixCryptoContext, keyId: string): Buffer {
  if (!exactFields(context, "environment,locationId,organizationId,purpose,recordId,revision")
    || typeof context.environment !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(context.environment)
    || (context.purpose !== "pix-data" && context.purpose !== "wifi-data")
    || ![context.organizationId, context.locationId, context.recordId].every(id => typeof id === "string" && uuidPattern.test(id))
    || !Number.isSafeInteger(context.revision) || context.revision < 1) throw new PixCryptoError("CONTEXT_INVALID");
  // Tupla fixa: nao depende da ordem das propriedades nem de delimitadores em entradas.
  // AAD esperada vem do chamador autorizado, nunca e recuperada do envelope.
  return Buffer.from(JSON.stringify(["adscom-nfc-pix", 1, "AES-256-GCM", keyId,
    context.environment, context.purpose, context.organizationId, context.locationId, context.recordId, context.revision]), "utf8");
}
function decode(value: unknown, min: number, max: number): Buffer {
  if (typeof value !== "string" || value.length > Math.ceil(max * 4 / 3)
    || !/^[A-Za-z0-9_-]+$/.test(value)) throw new PixCryptoError("DECRYPT_FAILED");
  const decoded = Buffer.from(value, "base64url");
  if (decoded.length < min || decoded.length > max || decoded.toString("base64url") !== value) throw new PixCryptoError("DECRYPT_FAILED");
  return decoded;
}

// Snapshot defensivo: mudancas no Map/bytes do chamador nao alteram o chaveiro ativo.
// Rotacao cria outra instancia com chave ativa nova e antigas somente para leitura.
export function createPixCrypto(keyring: PixKeyring) {
  const keys = new Map<string, Buffer>();
  let activeKeyId: string;
  try {
    if (!keyring || !(keyring.keys instanceof Map) || keyring.keys.size < 1 || keyring.keys.size > 32
      || typeof keyring.activeKeyId !== "string" || !idPattern.test(keyring.activeKeyId)) throw new Error();
    activeKeyId = keyring.activeKeyId;
    for (const [id, bytes] of keyring.keys) {
      if (typeof id !== "string" || !idPattern.test(id) || !(bytes instanceof Uint8Array) || bytes.length !== 32) throw new Error();
      keys.set(id, Buffer.from(bytes));
    }
    if (!keys.has(activeKeyId)) throw new Error();
  } catch {
    for (const key of keys.values()) key.fill(0);
    throw new PixCryptoError("KEYRING_INVALID");
  }

  return Object.freeze({
    encrypt(plaintext: Uint8Array, context: PixCryptoContext): PixCryptoEnvelope {
      try {
        const associated = aad(context, activeKeyId);
        if (!(plaintext instanceof Uint8Array) || plaintext.length < 1 || plaintext.length > pixCryptoMaxBytes) throw new Error();
        const nonce = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", keys.get(activeKeyId)!, nonce, { authTagLength: 16 });
        cipher.setAAD(associated);
        const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
        return Object.freeze({ version: 1, keyId: activeKeyId, nonce: nonce.toString("base64url"),
          ciphertext: ciphertext.toString("base64url"), tag: cipher.getAuthTag().toString("base64url") });
      } catch {
        // Nem causa OpenSSL nem entrada sao anexadas ao erro.
        throw new PixCryptoError("ENCRYPT_FAILED");
      }
    },
    decrypt(envelope: unknown, context: PixCryptoContext): Buffer {
      let tentative: Buffer | undefined;
      let final: Buffer | undefined;
      try {
        if (!exactFields(envelope, "ciphertext,keyId,nonce,tag,version") || envelope.version !== 1
          || typeof envelope.keyId !== "string" || !idPattern.test(envelope.keyId)) throw new Error();
        const key = keys.get(envelope.keyId);
        if (!key) throw new Error();
        const nonce = decode(envelope.nonce, 12, 12);
        const tag = decode(envelope.tag, 16, 16);
        const ciphertext = decode(envelope.ciphertext, 1, pixCryptoMaxBytes);
        const decipher = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
        decipher.setAAD(aad(context, envelope.keyId));
        decipher.setAuthTag(tag);
        tentative = decipher.update(ciphertext);
        final = decipher.final(); // Autenticar ANTES de retornar qualquer byte.
        return Buffer.concat([tentative, final]);
      } catch {
        // Mesma resposta para chave ausente, contexto errado e adulteracao.
        throw new PixCryptoError("DECRYPT_FAILED");
      } finally {
        tentative?.fill(0);
        final?.fill(0);
      }
    },
  });
}
