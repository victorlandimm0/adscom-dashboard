// 08F.2: chaveiro do Pix, SOMENTE no servidor, lido de NFC_PIX_KEYRING (mesmo formato do ensaio sintetico de custodia,
// scripts/test-pix-custody.mjs). Ausente => Pix indisponivel (nunca chave padrao). Erros nunca contem o conteudo.
// Ambiente local: `npm run pix:keyring:local` grava um chaveiro aleatorio em .env.local. Producao: custodia PENDENTE.
import { createPixCrypto } from "./pix-crypto.ts";

export type PixKeyringHandle = { environment: string; crypto: ReturnType<typeof createPixCrypto> };

export function parsePixKeyring(raw: string | undefined): PixKeyringHandle | null {
  if (raw === undefined || raw === "") return null;
  try {
    if (raw.length > 16384) throw new Error();
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (typeof value !== "object" || value === null || Array.isArray(value)
      || Object.keys(value).sort().join(",") !== "activeKeyId,environment,keys,version" || value.version !== 1
      || typeof value.environment !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(value.environment)
      || !Array.isArray(value.keys) || value.keys.length < 1 || value.keys.length > 32) throw new Error();
    const keys = new Map<string, Uint8Array>();
    for (const item of value.keys as Record<string, unknown>[]) {
      if (typeof item !== "object" || item === null || Object.keys(item).sort().join(",") !== "id,key"
        || typeof item.id !== "string" || typeof item.key !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(item.key) || keys.has(item.id)) throw new Error();
      const key = Buffer.from(item.key, "base64url");
      if (key.length !== 32 || key.toString("base64url") !== item.key) throw new Error();
      keys.set(item.id, key);
    }
    return { environment: value.environment, crypto: createPixCrypto({ activeKeyId: value.activeKeyId as string, keys }) };
  } catch {
    throw new Error("PIX_KEYRING_INVALID");
  }
}

let cached: { raw: string | undefined; handle: PixKeyringHandle | null } | null = null;
// Instancia por processo (reconstruida se a variavel mudar). Chaveiro invalido => indisponivel, sem detalhes.
export function serverPixKeyring(): PixKeyringHandle | null {
  const raw = process.env.NFC_PIX_KEYRING;
  if (cached && cached.raw === raw) return cached.handle;
  let handle: PixKeyringHandle | null = null;
  try { handle = parsePixKeyring(raw); } catch { console.error("NFC Pix: chaveiro do servidor invalido; Pix indisponivel."); }
  cached = { raw, handle };
  return handle;
}
