// 08F.3: Wi-Fi por unidade no Dashboard (mesmo modelo do Pix, location-pix.ts). Leitura pelo JWT do usuario (RLS) e
// escrita SOMENTE pelas funcoes do banco (nfc_save_location_wifi_draft / nfc_publish_location_wifi), que revalidam
// sessao, vinculo, revisoes e idempotencia. O servidor cifra/decifra com o mesmo chaveiro (finalidade "wifi-data").
import { randomUUID } from "node:crypto";
import { classifyMenuError } from "./menus.ts";
import type { PixKeyringHandle } from "./pix-keyring.ts";
import { openWifiNetwork, sealWifiNetwork, wifiRecordContext } from "./wifi-record.ts";
import { WifiValidationError, wifiSecurities, type WifiNetwork, type WifiSecurity } from "./wifi.ts";

export const saveLocationWifiRpc = "nfc_save_location_wifi_draft";
export const publishLocationWifiRpc = "nfc_publish_location_wifi";
export const wifiSecurityLabels: Record<WifiSecurity, string> = { WPA: "Com senha (WPA/WPA2/WPA3)", OPEN: "Aberta (sem senha)" };

type QueryResult = { data: unknown; error: { code?: string | null; message?: string } | null };
// Interface minima do cliente Supabase usada aqui (facilita testes sem rede).
export type WifiClient = {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<QueryResult>;
  from(table: string): any; // eslint-disable-line @typescript-eslint/no-explicit-any
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isRevision = (value: unknown, min: number) => typeof value === "number" && Number.isSafeInteger(value) && value >= min;

export type LocationWifiView = {
  location: { id: string; name: string };
  draft: null | { revision: number; publicationRevision: number; enabled: boolean; security: WifiSecurity; network: WifiNetwork | null };
  published: null | { versionNumber: number; enabled: boolean; draftRevision: number };
  // Rascunho diferente do publicado (inclui "nunca publicado").
  pendingChanges: boolean;
};

export type WifiResult =
  | { status: "CONFIRMED"; revision?: number; version?: number; enabled?: boolean; replay?: boolean }
  | { status: "INVALID"; field: WifiValidationError["field"] | "request" }
  | { status: "ABORTED" | "UNKNOWN"; reason: string }
  | { status: "UNAVAILABLE" };

export function newWifiPublishKey(): string {
  return `wifi-publish-${randomUUID()}`;
}

export async function loadLocationWifi(client: WifiClient, ring: PixKeyringHandle | null, organizationId: string, locationId: string)
  : Promise<LocationWifiView | null | "ERROR"> {
  if (!uuid.test(organizationId) || !uuid.test(locationId)) return null;
  const location = await client.from("locations").select("id, name").eq("organization_id", organizationId).eq("id", locationId).maybeSingle();
  if (location.error) return "ERROR";
  if (!location.data) return null;
  const draftRow = await client.from("nfc_location_wifi_drafts").select("draft_revision, publication_revision, enabled, security, envelope")
    .eq("organization_id", organizationId).eq("location_id", locationId).maybeSingle();
  if (draftRow.error) return "ERROR";
  let draft: LocationWifiView["draft"] = null;
  let published: LocationWifiView["published"] = null;
  if (draftRow.data) {
    const row = draftRow.data as { draft_revision: number; publication_revision: number; enabled: boolean; security: WifiSecurity; envelope: unknown };
    if (!isRevision(row.draft_revision, 1) || !isRevision(row.publication_revision, 0) || !wifiSecurities.includes(row.security)) return "ERROR";
    let network: WifiNetwork | null = null;
    if (ring) {
      try {
        network = openWifiNetwork(ring, wifiRecordContext(ring, { organizationId, locationId, revision: row.draft_revision }), row.security, row.envelope);
      } catch { network = null; } // chaveiro diferente ou dado adulterado: nunca exibir conteudo parcial
    }
    draft = { revision: row.draft_revision, publicationRevision: row.publication_revision, enabled: row.enabled, security: row.security, network };
    if (row.publication_revision > 0) {
      const version = await client.from("nfc_location_wifi_versions").select("version_number, enabled, draft_revision")
        .eq("organization_id", organizationId).eq("location_id", locationId).eq("version_number", row.publication_revision).maybeSingle();
      if (version.error || !version.data) return "ERROR";
      const v = version.data as { version_number: number; enabled: boolean; draft_revision: number };
      published = { versionNumber: v.version_number, enabled: v.enabled, draftRevision: v.draft_revision };
    }
  }
  return { location: { id: location.data.id as string, name: location.data.name as string }, draft, published,
    pendingChanges: draft !== null && (published === null || published.draftRevision !== draft.revision) };
}

export type LocationWifiSummary = { id: string; name: string; state: "NONE" | "DRAFT" | "PUBLISHED" | "DISABLED"; pendingChanges: boolean };
export async function listLocationWifi(client: WifiClient, organizationId: string): Promise<LocationWifiSummary[] | "ERROR"> {
  if (!uuid.test(organizationId)) return "ERROR";
  const [locations, drafts, versions] = await Promise.all([
    client.from("locations").select("id, name").eq("organization_id", organizationId).order("name").order("id").limit(500),
    client.from("nfc_location_wifi_drafts").select("location_id, draft_revision, publication_revision").eq("organization_id", organizationId).limit(500),
    client.from("nfc_location_wifi_versions").select("location_id, version_number, enabled, draft_revision").eq("organization_id", organizationId).limit(5000),
  ]);
  if (locations.error || drafts.error || versions.error) return "ERROR";
  type D = { location_id: string; draft_revision: number; publication_revision: number };
  type V = { location_id: string; version_number: number; enabled: boolean; draft_revision: number };
  return (locations.data as { id: string; name: string }[]).map(location => {
    const draft = (drafts.data as D[]).find(d => d.location_id === location.id);
    const current = draft && (versions.data as V[]).find(v => v.location_id === location.id && v.version_number === draft.publication_revision);
    const state = !draft ? "NONE" : !current ? "DRAFT" : current.enabled ? "PUBLISHED" : "DISABLED";
    return { id: location.id, name: location.name, state, pendingChanges: !!draft && (!current || current.draft_revision !== draft.draft_revision) };
  });
}

function classify(error: QueryResult["error"]): WifiResult {
  const result = classifyMenuError(error);
  return result.status === "ABORTED" ? { status: "ABORTED", reason: result.reason } : { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" };
}

// Salvar: valida e cifra ANTES de enviar (revisao base + 1 na AAD); o banco confirma a revisao.
export async function saveLocationWifiDraft(client: WifiClient, ring: PixKeyringHandle | null, request: {
  organizationId: string; locationId: string; baseRevision: number; enabled: boolean; network: unknown }): Promise<WifiResult> {
  if (!ring) return { status: "UNAVAILABLE" };
  if (!uuid.test(request.organizationId) || !uuid.test(request.locationId) || !isRevision(request.baseRevision, 0)
    || typeof request.enabled !== "boolean") return { status: "INVALID", field: "request" };
  let envelope;
  let security: WifiSecurity;
  try {
    envelope = sealWifiNetwork(ring, wifiRecordContext(ring, { organizationId: request.organizationId, locationId: request.locationId,
      revision: request.baseRevision + 1 }), request.network);
    security = (request.network as { security: WifiSecurity }).security;
  } catch (error) {
    return { status: "INVALID", field: error instanceof WifiValidationError ? error.field : "network" };
  }
  let response: QueryResult;
  try {
    response = await client.rpc(saveLocationWifiRpc, { location_id: request.locationId, base_revision: request.baseRevision,
      enabled: request.enabled, security, envelope });
  } catch { return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" }; }
  if (response.error) return classify(response.error);
  const data = response.data as { status?: unknown; revision?: unknown } | null;
  if (data?.status !== "SAVED" || data.revision !== request.baseRevision + 1) return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" };
  return { status: "CONFIRMED", revision: data.revision as number };
}

export async function publishLocationWifi(client: WifiClient, request: {
  locationId: string; baseDraftRevision: number; basePublicationRevision: number; idempotencyKey: string }): Promise<WifiResult> {
  if (!uuid.test(request.locationId) || !isRevision(request.baseDraftRevision, 1) || !isRevision(request.basePublicationRevision, 0)
    || !/^wifi-publish-[0-9a-f-]{36}$/.test(request.idempotencyKey)) return { status: "INVALID", field: "request" };
  let response: QueryResult;
  try {
    response = await client.rpc(publishLocationWifiRpc, { location_id: request.locationId, base_draft_revision: request.baseDraftRevision,
      base_publication_revision: request.basePublicationRevision, idempotency_key: request.idempotencyKey });
  } catch { return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" }; }
  if (response.error) return classify(response.error);
  const data = response.data as { status?: unknown; version?: unknown; enabled?: unknown } | null;
  if ((data?.status !== "PUBLISHED" && data?.status !== "IDEMPOTENT_REPLAY") || !isRevision(data.version, 1) || typeof data.enabled !== "boolean") {
    return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" };
  }
  return { status: "CONFIRMED", version: data.version as number, enabled: data.enabled, replay: data.status === "IDEMPOTENT_REPLAY" };
}
