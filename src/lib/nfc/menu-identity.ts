// Regras de domínio da identidade visual do Menu Digital (capa e foto de perfil), decisões APROVADAS em 19/11/2026
// (docs/nfc-produto.md, "Identidade visual do menu"). Módulo PURO: sem banco, Storage, rede ou interface.
// Fixa em código testável: forma do rascunho, resolução por unidade, bloqueio de publicação sem foto,
// unidades afetadas (prévia da publicação conjunta) e combinação de alterações concorrentes por parte.
// NÃO define limites numéricos de imagem (pendentes de homologação) nem a representação física no banco.

export type Framing = { focusX: number; focusY: number; zoom: number };
export type IdentityImage = { assetId: string; framing: Framing };
export type ProfileOverride = { mode: "INHERIT" } | { mode: "REPLACE"; image: IdentityImage };
export type CoverOverride = { mode: "INHERIT" } | { mode: "REPLACE"; image: IdentityImage } | { mode: "HIDE" };
export type LocationOverride = { profile: ProfileOverride; cover: CoverOverride };
// Padrão do menu + substituições por unidade (chave: id da unidade da mesma organização).
export type MenuIdentity = { profile: IdentityImage | null; cover: IdentityImage | null; locations: Record<string, LocationOverride> };
export type ResolvedIdentity = {
  profile: IdentityImage | null; profileSource: "MENU" | "LOCATION";
  cover: IdentityImage | null; coverSource: "MENU" | "LOCATION" | "HIDDEN" | "NONE";
};
export type IdentityBlocker = { scope: "MENU" | string; code: "PROFILE_REQUIRED" };
export type IdentityPart = "MENU_PROFILE" | "MENU_COVER" | `${string}:PROFILE` | `${string}:COVER`;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const INHERIT = { mode: "INHERIT" } as const;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const hasOnlyKeys = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).length === keys.length && keys.every((k) => k in v);
const unit = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;

// Enquadramento independente por imagem e uso: foco normalizado (0..1) e zoom ≥ 1 (1 = imagem inteira cobrindo a área).
// Somente limites matemáticos; o teto de zoom e quaisquer limites de produto continuam PENDENTES.
export function isValidFraming(v: unknown): v is Framing {
  return isRecord(v) && hasOnlyKeys(v, ["focusX", "focusY", "zoom"]) && unit(v.focusX) && unit(v.focusY)
    && typeof v.zoom === "number" && Number.isFinite(v.zoom) && v.zoom >= 1;
}

function parseImage(v: unknown): IdentityImage | null {
  if (!isRecord(v) || !hasOnlyKeys(v, ["assetId", "framing"]) || typeof v.assetId !== "string" || !uuidPattern.test(v.assetId) || !isValidFraming(v.framing)) return null;
  return { assetId: v.assetId, framing: { focusX: v.framing.focusX, focusY: v.framing.focusY, zoom: v.framing.zoom } };
}

// Foto: herdar ou substituir (NÃO há "ocultar"). Capa: herdar, substituir ou ocultar.
function parseOverride(v: unknown, allowHide: boolean): ProfileOverride | CoverOverride | null {
  if (!isRecord(v)) return null;
  if (v.mode === "INHERIT" && hasOnlyKeys(v, ["mode"])) return INHERIT;
  if (v.mode === "HIDE" && allowHide && hasOnlyKeys(v, ["mode"])) return { mode: "HIDE" };
  if (v.mode === "REPLACE" && hasOnlyKeys(v, ["mode", "image"])) { const image = parseImage(v.image); return image && { mode: "REPLACE", image }; }
  return null;
}

// Validação estrutural estrita (entrada não confiável). Rascunho incompleto (sem foto) é representável;
// a obrigatoriedade da foto é checada na publicação (identityPublishBlockers).
export function parseMenuIdentity(v: unknown): MenuIdentity | null {
  if (!isRecord(v) || !hasOnlyKeys(v, ["profile", "cover", "locations"]) || !isRecord(v.locations)) return null;
  const profile = v.profile === null ? null : parseImage(v.profile);
  const cover = v.cover === null ? null : parseImage(v.cover);
  if ((v.profile !== null && !profile) || (v.cover !== null && !cover)) return null;
  const locations: Record<string, LocationOverride> = {};
  for (const [id, o] of Object.entries(v.locations)) {
    if (!uuidPattern.test(id) || !isRecord(o) || !hasOnlyKeys(o, ["profile", "cover"])) return null;
    const p = parseOverride(o.profile, false) as ProfileOverride | null, c = parseOverride(o.cover, true) as CoverOverride | null;
    if (!p || !c) return null;
    locations[id] = { profile: p, cover: c };
  }
  return { profile, cover, locations };
}

const overrideOf = (identity: MenuIdentity, locationId: string | null): LocationOverride =>
  (locationId && identity.locations[locationId]) || { profile: INHERIT, cover: INHERIT };

// Placa sem unidade (institucional) e unidade sem substituição usam o padrão do menu.
export function resolveIdentity(identity: MenuIdentity, locationId: string | null): ResolvedIdentity {
  const o = overrideOf(identity, locationId);
  const profile = o.profile.mode === "REPLACE" ? { profile: o.profile.image, profileSource: "LOCATION" as const } : { profile: identity.profile, profileSource: "MENU" as const };
  const cover = o.cover.mode === "REPLACE" ? { cover: o.cover.image, coverSource: "LOCATION" as const }
    : o.cover.mode === "HIDE" ? { cover: null, coverSource: "HIDDEN" as const }
    : { cover: identity.cover, coverSource: identity.cover ? "MENU" as const : "NONE" as const };
  return { ...profile, ...cover };
}

// Foto obrigatória: o padrão do menu precisa ter foto e toda unidade afetada precisa resolvê-la. Capa nunca bloqueia.
export function identityPublishBlockers(identity: MenuIdentity, affectedLocationIds: readonly string[]): IdentityBlocker[] {
  const out: IdentityBlocker[] = identity.profile ? [] : [{ scope: "MENU", code: "PROFILE_REQUIRED" }];
  for (const id of affectedLocationIds) if (!resolveIdentity(identity, id).profile) out.push({ scope: id, code: "PROFILE_REQUIRED" });
  return out;
}

const sameImage = (a: IdentityImage | null, b: IdentityImage | null) => a === b || (!!a && !!b && a.assetId === b.assetId
  && a.framing.focusX === b.framing.focusX && a.framing.focusY === b.framing.focusY && a.framing.zoom === b.framing.zoom);
const sameResolved = (a: ResolvedIdentity, b: ResolvedIdentity) => sameImage(a.profile, b.profile) && sameImage(a.cover, b.cover);

// Prévia da publicação conjunta: o padrão (placas institucionais) e as unidades cujo resultado VISÍVEL muda.
export function identityAffectedScopes(before: MenuIdentity, after: MenuIdentity, locationIds: readonly string[]): { menu: boolean; locations: string[] } {
  return {
    menu: !sameResolved(resolveIdentity(before, null), resolveIdentity(after, null)),
    locations: locationIds.filter((id) => !sameResolved(resolveIdentity(before, id), resolveIdentity(after, id))),
  };
}

// ---------- Concorrência: combinação em três vias por parte (padrão: foto/capa; cada unidade: foto/capa) ----------
type PartValue = IdentityImage | null | ProfileOverride | CoverOverride;
const samePart = (a: PartValue, b: PartValue): boolean => {
  if (a === null || b === null || !("mode" in a) || !("mode" in b)) return a === b || (a !== null && b !== null && !("mode" in a) && !("mode" in b) && sameImage(a, b));
  return a.mode === b.mode && (a.mode !== "REPLACE" || (b.mode === "REPLACE" && sameImage(a.image, b.image)));
};

// Partes diferentes se combinam; a mesma parte alterada para valores diferentes é conflito explícito (nada é sobrescrito).
export function mergeIdentity(base: MenuIdentity, mine: MenuIdentity, theirs: MenuIdentity):
  { ok: true; merged: MenuIdentity } | { ok: false; conflicts: IdentityPart[] } {
  const conflicts: IdentityPart[] = [];
  const pick = <T extends PartValue>(part: IdentityPart, b: T, m: T, t: T): T => {
    if (samePart(m, b)) return t;
    if (samePart(t, b) || samePart(m, t)) return m;
    conflicts.push(part); return b;
  };
  const merged: MenuIdentity = {
    profile: pick("MENU_PROFILE", base.profile, mine.profile, theirs.profile),
    cover: pick("MENU_COVER", base.cover, mine.cover, theirs.cover),
    locations: {},
  };
  const ids = [...new Set([...Object.keys(base.locations), ...Object.keys(mine.locations), ...Object.keys(theirs.locations)])].sort();
  for (const id of ids) {
    const [b, m, t] = [overrideOf(base, id), overrideOf(mine, id), overrideOf(theirs, id)];
    const profile = pick(`${id}:PROFILE`, b.profile, m.profile, t.profile);
    const cover = pick(`${id}:COVER`, b.cover, m.cover, t.cover);
    if (profile.mode !== "INHERIT" || cover.mode !== "INHERIT") merged.locations[id] = { profile, cover }; // herdar tudo = sem entrada
  }
  return conflicts.length ? { ok: false, conflicts } : { ok: true, merged };
}
