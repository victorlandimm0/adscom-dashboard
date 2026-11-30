// 08F.2: dados do recebedor (chave, nome, cidade) cifrados em repouso com AES-256-GCM (pix-crypto.ts).
// AAD = ambiente + empresa + unidade + registro (a propria unidade: um Pix por unidade) + revisao do rascunho.
// A versao publicada copia o envelope e a revisao de origem: continua decifravel e imutavel.
// O tipo da chave fica em claro (listagem) e tambem dentro do cifrado; divergencia = recusa.
import type { PixCryptoContext, PixCryptoEnvelope } from "./pix-crypto.ts";
import type { PixKeyringHandle } from "./pix-keyring.ts";
import { normalizePixRecipient, type PixKeyType, type PixRecipient } from "./pix.ts";

export function pixRecordContext(ring: PixKeyringHandle, ids: { organizationId: string; locationId: string; revision: number }): PixCryptoContext {
  return { environment: ring.environment, purpose: "pix-data", organizationId: ids.organizationId, locationId: ids.locationId,
    recordId: ids.locationId, revision: ids.revision };
}

export function sealPixRecipient(ring: PixKeyringHandle, context: PixCryptoContext, input: unknown): PixCryptoEnvelope {
  const recipient = normalizePixRecipient(input);
  const plaintext = Buffer.from(JSON.stringify([recipient.keyType, recipient.key, recipient.merchantName, recipient.merchantCity]), "utf8");
  try { return ring.crypto.encrypt(plaintext, context); } finally { plaintext.fill(0); }
}

export function openPixRecipient(ring: PixKeyringHandle, context: PixCryptoContext, keyType: PixKeyType, envelope: unknown): PixRecipient {
  const bytes = ring.crypto.decrypt(envelope, context);
  try {
    const value = JSON.parse(bytes.toString("utf8")) as unknown;
    if (!Array.isArray(value) || value.length !== 4 || value[0] !== keyType) throw new Error();
    const recipient = normalizePixRecipient({ keyType: value[0], key: value[1], merchantName: value[2], merchantCity: value[3] });
    if (recipient.key !== value[1] || recipient.merchantName !== value[2] || recipient.merchantCity !== value[3]) throw new Error();
    return recipient;
  } catch {
    throw new Error("PIX_RECORD_INVALID");
  } finally {
    bytes.fill(0);
  }
}
