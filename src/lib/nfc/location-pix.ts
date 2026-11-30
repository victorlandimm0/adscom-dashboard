// 08F.2: Pix por unidade no Dashboard. Leitura pelo JWT do usuario (RLS) e escrita SOMENTE pelas funcoes do banco
// (nfc_save_location_pix_draft / nfc_publish_location_pix), que revalidam sessao, vinculo, revisoes e idempotencia.
// O servidor cifra/decifra com o chaveiro (pix-keyring.ts); o banco so guarda o envelope. Sem service_role.
import { randomUUID } from "node:crypto";
import { classifyMenuError } from "./menus.ts";
import type { PixKeyringHandle } from "./pix-keyring.ts";
import { openPixRecipient, pixRecordContext, sealPixRecipient } from "./pix-record.ts";
import { PixValidationError, type PixKeyType, type PixRecipient } from "./pix.ts";

export const saveLocationPixRpc = "nfc_save_location_pix_draft";
export const publishLocationPixRpc = "nfc_publish_location_pix";
export const pixKeyTypeLabels: Record<PixKeyType, string> = { CPF: "CPF", CNPJ: "CNPJ", EMAIL: "E-mail", EVP: "Chave aleatória" };

type QueryResult = { data: unknown; error: { code?: string | null; message?: string } | null };
// Interface minima do cliente Supabase usada aqui (facilita testes sem rede).
export type PixClient = {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<QueryResult>;
  from(table: string): any; // eslint-disable-line @typescript-eslint/no-explicit-any
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isRevision = (value: unknown, min: number) => typeof value === "number" && Number.isSafeInteger(value) && value >= min;
const keyTypes: readonly PixKeyType[] = ["CPF", "CNPJ", "EMAIL", "EVP"];

export type LocationPixView = {
  location: { id: string; name: string };
  draft: null | { revision: number; publicationRevision: number; enabled: boolean; keyType: PixKeyType; recipient: PixRecipient | null };
  published: null | { versionNumber: number; enabled: boolean; draftRevision: number };
  // Rascunho diferente do publicado (inclui "nunca publicado").
  pendingChanges: boolean;
};

export type PixResult =
  | { status: "CONFIRMED"; revision?: number; version?: number; enabled?: boolean; replay?: boolean }
  | { status: "INVALID"; field: PixValidationError["field"] | "request" }
  | { status: "ABORTED" | "UNKNOWN"; reason: string }
  | { status: "UNAVAILABLE" };

export function newPixPublishKey(): string {
  return `pix-publish-${randomUUID()}`;
}

export async function loadLocationPix(client: PixClient, ring: PixKeyringHandle | null, organizationId: string, locationId: string)
  : Promise<LocationPixView | null | "ERROR"> {
  if (!uuid.test(organizationId) || !uuid.test(locationId)) return null;
  const location = await client.from("locations").select("id, name").eq("organization_id", organizationId).eq("id", locationId).maybeSingle();
  if (location.error) return "ERROR";
  if (!location.data) return null;
  const draftRow = await client.from("nfc_location_pix_drafts").select("draft_revision, publication_revision, enabled, key_type, envelope")
    .eq("organization_id", organizationId).eq("location_id", locationId).maybeSingle();
  if (draftRow.error) return "ERROR";
  let draft: LocationPixView["draft"] = null;
  let published: LocationPixView["published"] = null;
  if (draftRow.data) {
    const row = draftRow.data as { draft_revision: number; publication_revision: number; enabled: boolean; key_type: PixKeyType; envelope: unknown };
    if (!isRevision(row.draft_revision, 1) || !isRevision(row.publication_revision, 0) || !keyTypes.includes(row.key_type)) return "ERROR";
    let recipient: PixRecipient | null = null;
    if (ring) {
      try {
        recipient = openPixRecipient(ring, pixRecordContext(ring, { organizationId, locationId, revision: row.draft_revision }), row.key_type, row.envelope);
      } catch { recipient = null; } // chaveiro diferente ou dado adulterado: nunca exibir conteudo parcial
    }
    draft = { revision: row.draft_revision, publicationRevision: row.publication_revision, enabled: row.enabled, keyType: row.key_type, recipient };
    if (row.publication_revision > 0) {
      const version = await client.from("nfc_location_pix_versions").select("version_number, enabled, draft_revision")
        .eq("organization_id", organizationId).eq("location_id", locationId).eq("version_number", row.publication_revision).maybeSingle();
      if (version.error || !version.data) return "ERROR";
      const v = version.data as { version_number: number; enabled: boolean; draft_revision: number };
      published = { versionNumber: v.version_number, enabled: v.enabled, draftRevision: v.draft_revision };
    }
  }
  return { location: { id: location.data.id as string, name: location.data.name as string }, draft, published,
    pendingChanges: draft !== null && (published === null || published.draftRevision !== draft.revision) };
}

export type LocationPixSummary = { id: string; name: string; state: "NONE" | "DRAFT" | "PUBLISHED" | "DISABLED"; pendingChanges: boolean };
export async function listLocationPix(client: PixClient, organizationId: string): Promise<LocationPixSummary[] | "ERROR"> {
  if (!uuid.test(organizationId)) return "ERROR";
  const [locations, drafts, versions] = await Promise.all([
    client.from("locations").select("id, name").eq("organization_id", organizationId).order("name").order("id").limit(500),
    client.from("nfc_location_pix_drafts").select("location_id, draft_revision, publication_revision").eq("organization_id", organizationId).limit(500),
    client.from("nfc_location_pix_versions").select("location_id, version_number, enabled, draft_revision").eq("organization_id", organizationId).limit(5000),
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

function classify(error: QueryResult["error"]): PixResult {
  const result = classifyMenuError(error);
  return result.status === "ABORTED" ? { status: "ABORTED", reason: result.reason } : { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" };
}

// Salvar: valida e cifra ANTES de enviar (revisao base + 1 na AAD); o banco confirma a revisao.
export async function saveLocationPixDraft(client: PixClient, ring: PixKeyringHandle | null, request: {
  organizationId: string; locationId: string; baseRevision: number; enabled: boolean; recipient: unknown }): Promise<PixResult> {
  if (!ring) return { status: "UNAVAILABLE" };
  if (!uuid.test(request.organizationId) || !uuid.test(request.locationId) || !isRevision(request.baseRevision, 0)
    || typeof request.enabled !== "boolean") return { status: "INVALID", field: "request" };
  let envelope;
  let keyType: PixKeyType;
  try {
    envelope = sealPixRecipient(ring, pixRecordContext(ring, { organizationId: request.organizationId, locationId: request.locationId,
      revision: request.baseRevision + 1 }), request.recipient);
    keyType = (request.recipient as { keyType: PixKeyType }).keyType;
  } catch (error) {
    return { status: "INVALID", field: error instanceof PixValidationError ? error.field : "recipient" };
  }
  let response: QueryResult;
  try {
    response = await client.rpc(saveLocationPixRpc, { location_id: request.locationId, base_revision: request.baseRevision,
      enabled: request.enabled, key_type: keyType, envelope });
  } catch { return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" }; }
  if (response.error) return classify(response.error);
  const data = response.data as { status?: unknown; revision?: unknown } | null;
  if (data?.status !== "SAVED" || data.revision !== request.baseRevision + 1) return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" };
  return { status: "CONFIRMED", revision: data.revision as number };
}

export async function publishLocationPix(client: PixClient, request: {
  locationId: string; baseDraftRevision: number; basePublicationRevision: number; idempotencyKey: string }): Promise<PixResult> {
  if (!uuid.test(request.locationId) || !isRevision(request.baseDraftRevision, 1) || !isRevision(request.basePublicationRevision, 0)
    || !/^pix-publish-[0-9a-f-]{36}$/.test(request.idempotencyKey)) return { status: "INVALID", field: "request" };
  let response: QueryResult;
  try {
    response = await client.rpc(publishLocationPixRpc, { location_id: request.locationId, base_draft_revision: request.baseDraftRevision,
      base_publication_revision: request.basePublicationRevision, idempotency_key: request.idempotencyKey });
  } catch { return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" }; }
  if (response.error) return classify(response.error);
  const data = response.data as { status?: unknown; version?: unknown; enabled?: unknown } | null;
  if ((data?.status !== "PUBLISHED" && data?.status !== "IDEMPOTENT_REPLAY") || !isRevision(data.version, 1) || typeof data.enabled !== "boolean") {
    return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" };
  }
  return { status: "CONFIRMED", version: data.version as number, enabled: data.enabled, replay: data.status === "IDEMPOTENT_REPLAY" };
}
