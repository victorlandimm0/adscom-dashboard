// Identidade padrao do Menu Digital no RASCUNHO (M2.0): leitura e gravacao com o JWT do usuario sobre as funcoes do M1
// (nfc_menu_identity_status / nfc_save_menu_identity), mais regras puras de edicao. Nao toca na publicacao.
// Foto de perfil: so pode ser trocada, nunca removida ou ocultada aqui. Capa: pode ser removida.
// "Ocultar" a capa e uma substituicao por UNIDADE (M2.2), distinta de "sem capa no padrao".
import type { SupabaseClient } from "@supabase/supabase-js";
import { isValidFraming, resolveIdentity, type CoverOverride, type Framing, type IdentityImage, type LocationOverride, type ProfileOverride,
  type ResolvedIdentity } from "./menu-identity.ts";

export type IdentityPartKind = "PROFILE" | "COVER";
export type DefaultIdentity = { profile: IdentityImage | null; cover: IdentityImage | null };
// M2.2: substituicao de uma unidade no rascunho, com a revisao PROPRIA da unidade (0 = sem linha, herda tudo).
export type LocationDraft = { locationId: string; revision: number; profile: ProfileOverride; cover: CoverOverride };
export type DraftIdentity = DefaultIdentity & { identityRevision: number; locationIdentityRevision?: number; locations?: LocationDraft[] };

export const defaultFraming: Readonly<Framing> = Object.freeze({ focusX: 0.5, focusY: 0.5, zoom: 1 });
// Teto SO da interface (proposta 11.3, ainda nao homologada). O banco aceita zoom >= 1; um valor maior ja salvo
// e preservado e exibido (o controle se estende ate ele), nunca reduzido em silencio.
export const framingZoomUiMax = 4;

const focusPattern = /^(0(\.[0-9]{1,4})?|1(\.0{1,4})?)$/;
const zoomPattern = /^[0-9]{1,2}(\.[0-9]{1,4})?$/;
export function parseFramingFields(focusX: unknown, focusY: unknown, zoom: unknown): Framing | null {
  if (typeof focusX !== "string" || typeof focusY !== "string" || typeof zoom !== "string") return null;
  if (!focusPattern.test(focusX) || !focusPattern.test(focusY) || !zoomPattern.test(zoom)) return null;
  const framing = { focusX: Number(focusX), focusY: Number(focusY), zoom: Number(zoom) };
  return isValidFraming(framing) ? framing : null;
}

// Representacao visual do enquadramento (prévia): foco como ponto de ancoragem e zoom como escala a partir dele.
export function framingStyle(framing: Framing) {
  const point = `${Math.round(framing.focusX * 10000) / 100}% ${Math.round(framing.focusY * 10000) / 100}%`;
  return { objectPosition: point, transform: `scale(${framing.zoom})`, transformOrigin: point };
}

export function withImage(identity: DefaultIdentity, part: IdentityPartKind, assetId: string): DefaultIdentity {
  const image: IdentityImage = { assetId, framing: { ...defaultFraming } };
  return part === "PROFILE" ? { profile: image, cover: identity.cover } : { profile: identity.profile, cover: image };
}
export function withFraming(identity: DefaultIdentity, part: IdentityPartKind, framing: Framing): DefaultIdentity | null {
  const current = part === "PROFILE" ? identity.profile : identity.cover;
  if (!current) return null;
  const image = { assetId: current.assetId, framing };
  return part === "PROFILE" ? { profile: image, cover: identity.cover } : { profile: identity.profile, cover: image };
}
export function withoutCover(identity: DefaultIdentity): DefaultIdentity | null {
  return identity.cover ? { profile: identity.profile, cover: null } : null;
}

// M2.1: foto de perfil obrigatoria em NOVAS publicacoes (mesma regra do banco, PT422). Capa nunca impede.
export type IdentityImpediment = { code: "PROFILE_REQUIRED" };
export function identityImpediments(identity: DefaultIdentity): IdentityImpediment[] {
  return identity.profile ? [] : [{ code: "PROFILE_REQUIRED" }];
}
export const identityImpedimentText = "Envie a foto de perfil: ela é obrigatória para publicar.";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function image(value: unknown): IdentityImage | null | undefined {
  if (value === null) return null;
  if (typeof value !== "object" || value === undefined) return undefined;
  const v = value as { assetId?: unknown; framing?: unknown };
  if (typeof v.assetId !== "string" || !uuid.test(v.assetId)) return undefined;
  const framing = v.framing as Record<string, unknown> | undefined;
  const parsed = framing ? { focusX: Number(framing.focusX), focusY: Number(framing.focusY), zoom: Number(framing.zoom) } : null;
  return parsed && isValidFraming(parsed) ? { assetId: v.assetId, framing: parsed } : undefined;
}

function override(value: unknown, allowHide: boolean): ProfileOverride | CoverOverride | undefined {
  const v = value as { mode?: unknown; image?: unknown } | null;
  if (!v || typeof v !== "object") return undefined;
  if (v.mode === "INHERIT") return { mode: "INHERIT" };
  if (v.mode === "HIDE" && allowHide) return { mode: "HIDE" };
  if (v.mode === "REPLACE") { const parsed = image(v.image); return parsed ? { mode: "REPLACE", image: parsed } : undefined; }
  return undefined;
}
function locations(value: unknown): LocationDraft[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: LocationDraft[] = [];
  for (const raw of value) {
    const v = raw as { locationId?: unknown; revision?: unknown; profile?: unknown; cover?: unknown } | null;
    const profile = override(v?.profile, false) as ProfileOverride | undefined;
    const cover = override(v?.cover, true) as CoverOverride | undefined;
    if (!v || typeof v.locationId !== "string" || !uuid.test(v.locationId) || !Number.isSafeInteger(v.revision) || (v.revision as number) < 1
      || !profile || !cover) return undefined;
    out.push({ locationId: v.locationId, revision: v.revision as number, profile, cover });
  }
  return out;
}

export type ReadIdentityResult = { status: "OK"; value: DraftIdentity } | { status: "FORBIDDEN" } | { status: "ERROR" };
export async function readMenuIdentity(client: SupabaseClient, menuId: string): Promise<ReadIdentityResult> {
  const { data, error } = await client.rpc("nfc_menu_identity_status", { menu_id: menuId });
  if (error) return error.code === "42501" ? { status: "FORBIDDEN" } : { status: "ERROR" };
  const body = data as { identityRevision?: unknown; locationIdentityRevision?: unknown; profile?: unknown; cover?: unknown; locations?: unknown } | null;
  const profile = image(body?.profile);
  const cover = image(body?.cover);
  const revision = body?.identityRevision;
  const aggregate = body?.locationIdentityRevision;
  const units = locations(body?.locations);
  if (profile === undefined || cover === undefined || !Number.isSafeInteger(revision) || (revision as number) < 1
    || !Number.isSafeInteger(aggregate) || (aggregate as number) < 0 || !units) return { status: "ERROR" };
  return { status: "OK", value: { identityRevision: revision as number, locationIdentityRevision: aggregate as number, profile, cover, locations: units } };
}

export type SaveIdentityResult = { status: "CONFIRMED"; identityRevision: number }
  | { status: "ABORTED"; reason: "FORBIDDEN" | "CONFLICT" | "INVALID" | "UNKNOWN" };
export async function saveMenuIdentity(client: SupabaseClient, input: { menuId: string; baseRevision: number; identity: DefaultIdentity }): Promise<SaveIdentityResult> {
  const { data, error } = await client.rpc("nfc_save_menu_identity", { menu_id: input.menuId, base_revision: input.baseRevision,
    content: { profile: input.identity.profile, cover: input.identity.cover } });
  if (error) {
    const reason = error.code === "42501" ? "FORBIDDEN" : error.code === "PT409" ? "CONFLICT" : error.code === "22023" ? "INVALID" : "UNKNOWN";
    return { status: "ABORTED", reason };
  }
  const revision = (data as { menu?: { identityRevision?: unknown } } | null)?.menu?.identityRevision;
  return Number.isSafeInteger(revision) ? { status: "CONFIRMED", identityRevision: revision as number } : { status: "ABORTED", reason: "UNKNOWN" };
}

// ===== M2.2: substituicoes por unidade (rascunho) =====
const inherit = { mode: "INHERIT" } as const;
export function locationDraft(identity: DraftIdentity, locationId: string): LocationDraft {
  return identity.locations?.find((l) => l.locationId === locationId) ?? { locationId, revision: 0, profile: inherit, cover: inherit };
}
// Identidade EFETIVA da unidade no rascunho (previa): mesma regra de resolucao do dominio (resolveIdentity).
export function effectiveLocationIdentity(identity: DraftIdentity, locationId: string): ResolvedIdentity {
  const overrides: Record<string, LocationOverride> = {};
  for (const l of identity.locations ?? []) overrides[l.locationId] = { profile: l.profile, cover: l.cover };
  return resolveIdentity({ profile: identity.profile, cover: identity.cover, locations: overrides }, locationId);
}
export function hasEffectiveOverride(draft: LocationDraft): boolean {
  return draft.profile.mode !== "INHERIT" || draft.cover.mode !== "INHERIT";
}
export function withLocationImage(draft: LocationDraft, part: IdentityPartKind, assetId: string): LocationDraft {
  const replaced = { mode: "REPLACE" as const, image: { assetId, framing: { ...defaultFraming } } };
  return part === "PROFILE" ? { ...draft, profile: replaced } : { ...draft, cover: replaced };
}
export function withLocationFraming(draft: LocationDraft, part: IdentityPartKind, framing: Framing): LocationDraft | null {
  const current = part === "PROFILE" ? draft.profile : draft.cover;
  if (current.mode !== "REPLACE") return null;
  const replaced = { mode: "REPLACE" as const, image: { assetId: current.image.assetId, framing } };
  return part === "PROFILE" ? { ...draft, profile: replaced } : { ...draft, cover: replaced };
}
// Foto: so voltar a herdar (nunca ocultar). Capa: herdar ou ocultar. Substituir exige imagem (withLocationImage).
export function withLocationMode(draft: LocationDraft, part: IdentityPartKind, mode: "INHERIT" | "HIDE"): LocationDraft | null {
  if (part === "PROFILE") return mode === "INHERIT" ? { ...draft, profile: inherit } : null;
  return { ...draft, cover: mode === "HIDE" ? { mode: "HIDE" } : inherit };
}
// Restaurar a heranca: SO no rascunho (a publicacao vigente nao muda ate a proxima publicacao valida).
export function restoreInheritance(draft: LocationDraft): LocationDraft | null {
  return hasEffectiveOverride(draft) ? { ...draft, profile: inherit, cover: inherit } : null;
}
// Mudanca na identidade padrao: unidades que HERDAM a parte alterada (sao afetadas pela mudanca).
export function inheritingLocations(identity: DraftIdentity, part: IdentityPartKind, locationIds: readonly string[]): string[] {
  return locationIds.filter((id) => (part === "PROFILE" ? locationDraft(identity, id).profile : locationDraft(identity, id).cover).mode === "INHERIT");
}

export type SaveLocationIdentityResult = { status: "CONFIRMED"; revision: number; locationIdentityRevision: number }
  | { status: "ABORTED"; reason: "FORBIDDEN" | "CONFLICT" | "INVALID" | "UNKNOWN" };
// Grava a substituicao da unidade com a revisao PROPRIA dela (PT409 se mudou desde a leitura). Validacoes no banco.
export async function saveLocationIdentity(client: SupabaseClient, input: { menuId: string; draft: LocationDraft }): Promise<SaveLocationIdentityResult> {
  const { data, error } = await client.rpc("nfc_save_menu_location_identity", { menu_id: input.menuId, location_id: input.draft.locationId,
    base_revision: input.draft.revision, content: { profile: input.draft.profile, cover: input.draft.cover } });
  if (error) {
    const reason = error.code === "42501" ? "FORBIDDEN" : error.code === "PT409" ? "CONFLICT" : error.code === "22023" ? "INVALID" : "UNKNOWN";
    return { status: "ABORTED", reason };
  }
  const body = data as { locationIdentityRevision?: unknown; identity?: { revision?: unknown } } | null;
  const revision = body?.identity?.revision;
  const aggregate = body?.locationIdentityRevision;
  return Number.isSafeInteger(revision) && Number.isSafeInteger(aggregate)
    ? { status: "CONFIRMED", revision: revision as number, locationIdentityRevision: aggregate as number } : { status: "ABORTED", reason: "UNKNOWN" };
}
