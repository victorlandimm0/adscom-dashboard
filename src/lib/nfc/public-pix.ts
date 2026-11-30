// 08F.2: Pix na pagina publica da placa. Somente a versao VIGENTE publicada (nfc_private.resolve_plate_pix pelo executor
// do resolvedor), decifrada no servidor; o rascunho nunca e lido aqui. BR Code e matriz do QR sao gerados juntos no
// servidor. Nenhum dado do recebedor, valor ou payload vai para logs.
import { createHash } from "node:crypto";
import { isPublicCode, resolverExecutorRole, resolverPool } from "./public-resolver.ts";
import { serverPixKeyring, type PixKeyringHandle } from "./pix-keyring.ts";
import { openPixRecipient, pixRecordContext } from "./pix-record.ts";
import { parsePixAmount, serializePixBrCode, type PixKeyType, type PixRecipient } from "./pix.ts";
import { pixQrMatrix, type PixQr } from "./pix-qr.ts";
import { extrasHtml } from "./public-extras/safe-html.ts";
import type { MenuExtraPanel } from "./public-resolver-response.ts";
import { pixKeyTypeLabels } from "./location-pix.ts";

export type PublicPix = { tag: string; recipient: PixRecipient };
export type PixQuery = (code: string) => Promise<{ executor: unknown; pix: unknown }>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const keyTypes: readonly PixKeyType[] = ["CPF", "CNPJ", "EMAIL", "EVP"];

// Marca publica da versao (nao revela o identificador interno): muda a cada publicacao.
export const pixVersionTag = (versionId: string) => createHash("sha256").update(`nfc-pix-version:${versionId}`, "utf8").digest("hex").slice(0, 16);

function defaultQuery(): PixQuery | null {
  const pool = resolverPool();
  if (!pool) return null;
  return async (code) => (await pool.query({ text: "select current_user as executor, nfc_private.resolve_plate_pix($1) as pix", values: [code] })).rows[0]
    ?? { executor: null, pix: null };
}

// null = sem Pix publicado e valido para esta placa agora; "ERROR" = indisponibilidade temporaria.
export async function resolvePublicPix(code: unknown, query: PixQuery | null = defaultQuery(),
  ring: PixKeyringHandle | null = serverPixKeyring()): Promise<PublicPix | null | "ERROR"> {
  if (!isPublicCode(code)) return null;
  if (!query || !ring) return null; // sem executor ou sem chaveiro: o Pix simplesmente nao aparece
  let row: { executor: unknown; pix: unknown };
  try { row = await query(code); } catch { return "ERROR"; }
  if (row.executor !== resolverExecutorRole) return "ERROR"; // credencial errada: fail closed
  const pix = row.pix as Record<string, unknown> | null;
  if (pix === null) return null;
  if (typeof pix !== "object" || typeof pix.version !== "string" || !uuid.test(pix.version) || typeof pix.organization !== "string"
    || !uuid.test(pix.organization) || typeof pix.location !== "string" || !uuid.test(pix.location) || !Number.isSafeInteger(pix.revision)
    || !keyTypes.includes(pix.keyType as PixKeyType)) return "ERROR";
  try {
    const recipient = openPixRecipient(ring, pixRecordContext(ring, { organizationId: pix.organization, locationId: pix.location,
      revision: pix.revision as number }), pix.keyType as PixKeyType, pix.envelope);
    return { tag: pixVersionTag(pix.version), recipient };
  } catch {
    return null; // nao decifravel/valido: nao exibir (nunca dado parcial)
  }
}

export type PixCharge = { payload: string; qr: PixQr; amountLabel: string | null };
const brl = (cents: number) => `R$ ${new Intl.NumberFormat("pt-BR").format(Math.floor(cents / 100))},${String(cents % 100).padStart(2, "0")}`;
export function buildPixCharge(recipient: PixRecipient, amountText: unknown): PixCharge {
  const cents = parsePixAmount(amountText);
  const payload = serializePixBrCode(recipient, cents);
  return { payload, qr: pixQrMatrix(payload), amountLabel: cents === null ? null : brl(cents) };
}

// Limitador de taxa em memoria (balde de fichas por chave). Por processo: complemento, nao substituto, do limite na
// borda (pendente para producao). Mapa podado para nao crescer sem limite.
export function createRateLimiter(options: { capacity: number; refillPerSecond: number; maxKeys?: number }) {
  const buckets = new Map<string, { tokens: number; at: number }>();
  const maxKeys = options.maxKeys ?? 10_000;
  return (key: string, now = Date.now()): { allowed: boolean; retryAfter: number } => {
    let bucket = buckets.get(key);
    if (!bucket) {
      if (buckets.size >= maxKeys) buckets.delete(buckets.keys().next().value as string);
      bucket = { tokens: options.capacity, at: now };
      buckets.set(key, bucket);
    }
    bucket.tokens = Math.min(options.capacity, bucket.tokens + ((now - bucket.at) / 1000) * options.refillPerSecond);
    bucket.at = now;
    if (bucket.tokens >= 1) { bucket.tokens -= 1; return { allowed: true, retryAfter: 0 }; }
    return { allowed: false, retryAfter: Math.max(1, Math.ceil((1 - bucket.tokens) / options.refillPerSecond)) };
  };
}

// Painel publico do Pix (conteudo escapado por extrasHtml; comportamento no script proprio da barra P3).
export function pixPanel(code: string, pix: PublicPix): MenuExtraPanel {
  const { recipient } = pix;
  const initial = recipient.merchantName.charAt(0).toUpperCase();
  const keyLabel = pixKeyTypeLabels[recipient.keyType];
  return {
    id: "pix", label: "Pagar com Pix", shortLabel: "Pix", title: "Pagar com Pix",
    body: extrasHtml`<div class="pix" data-pix="${`/p/${code}/pix`}" data-pix-versao="${pix.tag}">
<div class="receb"><span class="av" aria-hidden="true">${initial}</span><div><span class="rotulo">Recebedor</span><b>${recipient.merchantName}</b>
<span class="cid">${recipient.merchantCity}</span></div></div>
<div class="cartao chave"><span class="rotulo">Chave Pix (${keyLabel})</span><div class="linha"><code>${recipient.key}</code>
<button type="button" class="mini" data-copiar="${recipient.key}" data-copiado="Copiada" data-anuncio="Chave Pix copiada."><span class="rot">Copiar chave</span></button></div></div>
<div class="campo"><label for="pix-valor">Valor <small>opcional</small></label><div class="valor"><span class="moeda" aria-hidden="true">R$</span>
<input id="pix-valor" type="text" inputmode="decimal" autocomplete="off" enterkeyhint="done" placeholder="0,00" maxlength="9" aria-describedby="pix-ajuda"></div>
<p class="ajuda" id="pix-ajuda" data-pix-ajuda>Sem valor, você digita o valor no app do banco. Até R$ 99.999,99.</p></div>
<div class="qr" data-pix-qr data-estado="vazio"><div class="alvo" data-pix-alvo></div><p class="qv" data-pix-legenda></p></div>
<button type="button" class="btn pri" data-pix-copiar disabled data-copiado="Copiado" data-anuncio="Pix Copia e Cola copiado."><span class="rot">Copiar Pix Copia e Cola</span></button>
<p class="nota">Confira o nome do recebedor no app do seu banco antes de confirmar. O pagamento acontece no seu banco; a ADSCOM não processa pagamentos.</p>
</div>`,
  };
}
