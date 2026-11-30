// 08F.3: Wi-Fi na pagina publica da placa. Somente a versao VIGENTE publicada (nfc_private.resolve_plate_wifi pelo
// executor do resolvedor), decifrada no servidor; o rascunho nunca e lido aqui. O HTML do menu leva SO o painel vazio
// e a marca da versao: nome da rede, senha e QR saem apenas pelo POST /p/{codigo}/wifi quando o visitante abre o painel
// (acao explicita). Nenhum SSID ou senha vai para logs.
import { createHash } from "node:crypto";
import { isPublicCode, resolverExecutorRole, resolverPool } from "./public-resolver.ts";
import { serverPixKeyring, type PixKeyringHandle } from "./pix-keyring.ts";
import { openWifiNetwork, wifiRecordContext } from "./wifi-record.ts";
import { wifiSecurities, type WifiNetwork, type WifiSecurity } from "./wifi.ts";
import { extrasHtml } from "./public-extras/safe-html.ts";
import type { MenuExtraPanel } from "./public-resolver-response.ts";

export type PublicWifi = { tag: string; network: WifiNetwork };
export type WifiQuery = (code: string) => Promise<{ executor: unknown; wifi: unknown }>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Marca publica da versao (nao revela o identificador interno e difere da marca do Pix): muda a cada publicacao.
export const wifiVersionTag = (versionId: string) => createHash("sha256").update(`nfc-wifi-version:${versionId}`, "utf8").digest("hex").slice(0, 16);

function defaultQuery(): WifiQuery | null {
  const pool = resolverPool();
  if (!pool) return null;
  return async (code) => (await pool.query({ text: "select current_user as executor, nfc_private.resolve_plate_wifi($1) as wifi", values: [code] })).rows[0]
    ?? { executor: null, wifi: null };
}

// null = sem Wi-Fi publicado e valido para esta placa agora; "ERROR" = indisponibilidade temporaria.
export async function resolvePublicWifi(code: unknown, query: WifiQuery | null = defaultQuery(),
  ring: PixKeyringHandle | null = serverPixKeyring()): Promise<PublicWifi | null | "ERROR"> {
  if (!isPublicCode(code)) return null;
  if (!query || !ring) return null; // sem executor ou sem chaveiro: o Wi-Fi simplesmente nao aparece
  let row: { executor: unknown; wifi: unknown };
  try { row = await query(code); } catch { return "ERROR"; }
  if (row.executor !== resolverExecutorRole) return "ERROR"; // credencial errada: fail closed
  const wifi = row.wifi as Record<string, unknown> | null;
  if (wifi === null) return null;
  if (typeof wifi !== "object" || typeof wifi.version !== "string" || !uuid.test(wifi.version) || typeof wifi.organization !== "string"
    || !uuid.test(wifi.organization) || typeof wifi.location !== "string" || !uuid.test(wifi.location) || !Number.isSafeInteger(wifi.revision)
    || !wifiSecurities.includes(wifi.security as WifiSecurity)) return "ERROR";
  try {
    const network = openWifiNetwork(ring, wifiRecordContext(ring, { organizationId: wifi.organization, locationId: wifi.location,
      revision: wifi.revision as number }), wifi.security as WifiSecurity, wifi.envelope);
    return { tag: wifiVersionTag(wifi.version), network };
  } catch {
    return null; // nao decifravel/valido: nao exibir (nunca dado parcial)
  }
}

// Painel publico do Wi-Fi: SO a estrutura. Os dados chegam pelo script proprio da barra P3 ao abrir o painel.
export function wifiPanel(code: string, wifi: PublicWifi): MenuExtraPanel {
  return {
    id: "wifi", label: "Conectar ao Wi-Fi", shortLabel: "Wi-Fi", title: "Wi-Fi para visitantes",
    body: extrasHtml`<div class="wifi" data-wifi="${`/p/${code}/wifi`}" data-wifi-versao="${wifi.tag}" data-estado="vazio">
<div class="cartao chave"><span class="rotulo">Rede</span><div class="linha"><code data-wifi-rede>Carregando…</code></div></div>
<div class="cartao chave" data-wifi-senha-caixa><span class="rotulo">Senha</span><div class="linha"><code data-wifi-senha>Carregando…</code>
<button type="button" class="mini" data-wifi-copiar disabled data-copiado="Copiada" data-anuncio="Senha do Wi-Fi copiada."><span class="rot">Copiar senha</span></button></div></div>
<div class="qr" data-wifi-qr data-estado="vazio"><div class="alvo" data-wifi-alvo></div><p class="qv" data-wifi-legenda></p></div>
<p class="nota">Em outro celular, aponte a câmera para o QR Code. Neste aparelho, copie a senha e escolha a rede nas configurações de Wi-Fi.</p>
</div>`,
  };
}
