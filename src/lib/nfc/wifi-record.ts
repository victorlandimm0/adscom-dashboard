// 08F.3: rede Wi-Fi (SSID, senha e perfil) cifrada em repouso com o MESMO chaveiro do servidor do Pix (pix-keyring.ts),
// mas com finalidade propria na AAD ("wifi-data"): um envelope do Wi-Fi nunca abre como Pix e vice-versa.
// AAD = ambiente + finalidade + empresa + unidade + registro (a propria unidade) + revisao do rascunho.
// O perfil fica em claro (listagem) e tambem dentro do cifrado; divergencia = recusa.
import type { PixCryptoContext, PixCryptoEnvelope } from "./pix-crypto.ts";
import type { PixKeyringHandle } from "./pix-keyring.ts";
import { normalizeWifiNetwork, type WifiNetwork, type WifiSecurity } from "./wifi.ts";

export function wifiRecordContext(ring: PixKeyringHandle, ids: { organizationId: string; locationId: string; revision: number }): PixCryptoContext {
  return { environment: ring.environment, purpose: "wifi-data", organizationId: ids.organizationId, locationId: ids.locationId,
    recordId: ids.locationId, revision: ids.revision };
}

export function sealWifiNetwork(ring: PixKeyringHandle, context: PixCryptoContext, input: unknown): PixCryptoEnvelope {
  const network = normalizeWifiNetwork(input);
  const plaintext = Buffer.from(JSON.stringify([network.security, network.ssid, network.password]), "utf8");
  try { return ring.crypto.encrypt(plaintext, context); } finally { plaintext.fill(0); }
}

export function openWifiNetwork(ring: PixKeyringHandle, context: PixCryptoContext, security: WifiSecurity, envelope: unknown): WifiNetwork {
  const bytes = ring.crypto.decrypt(envelope, context);
  try {
    const value = JSON.parse(bytes.toString("utf8")) as unknown;
    if (!Array.isArray(value) || value.length !== 3 || value[0] !== security) throw new Error();
    const network = normalizeWifiNetwork({ security: value[0], ssid: value[1], password: value[2] });
    if (network.ssid !== value[1] || network.password !== value[2]) throw new Error();
    return network;
  } catch {
    throw new Error("WIFI_RECORD_INVALID");
  } finally {
    bytes.fill(0);
  }
}
