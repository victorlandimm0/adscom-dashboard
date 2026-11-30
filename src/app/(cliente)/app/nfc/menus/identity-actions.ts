"use server";

// Identidade padrao do Menu Digital no RASCUNHO (M2.0): enquadramento e remocao da capa. Corpo pequeno (limite padrao
// de 1 MB das Server Actions); o UPLOAD usa a rota propria /app/nfc/menus/[menuId]/identidade (teto proprio).
// Cada action reaplica sessao, papel, vinculo e empresa ATUAL; o banco revalida tudo (funcoes do M1).
// A foto de perfil nunca e removida nem ocultada aqui. A publicacao nao muda neste incremento.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getOrganizationContext } from "@/lib/organizations/context";
import { isOrganizationId } from "@/lib/organizations/selection";
import { createClient } from "@/lib/supabase/server";
import { locationDraft, parseFramingFields, readMenuIdentity, restoreInheritance, saveLocationIdentity, saveMenuIdentity, withFraming,
  withLocationFraming, withLocationMode, withoutCover, type DefaultIdentity, type LocationDraft } from "@/lib/nfc/menu-identity-editor";

const revisionPattern = /^[0-9]{1,16}$/;

async function identityInCurrentOrganization(formData: FormData) {
  const menuId = formData.get("menu_id");
  if (!isOrganizationId(menuId)) redirect("/app/nfc/menus?status=unavailable");
  const { loadFailed, currentOrganization } = await getOrganizationContext();
  if (loadFailed || !currentOrganization) redirect("/app/nfc/menus?status=unavailable");
  const supabase = await createClient();
  const menu = await supabase.from("nfc_menus").select("id").eq("id", menuId).eq("organization_id", currentOrganization.id).maybeSingle();
  if (menu.error || !menu.data) redirect("/app/nfc/menus?status=unavailable");
  const back = (code: string): never => redirect(`/app/nfc/menus/${menuId}?identidade=${code}#identidade`);
  const base = formData.get("base_revision");
  if (typeof base !== "string" || !revisionPattern.test(base)) return back("invalido");
  const current = await readMenuIdentity(supabase, menuId);
  if (current.status === "FORBIDDEN") redirect("/app/nfc/menus?status=unavailable");
  if (current.status === "ERROR") return back("indisponivel");
  return { supabase, menuId, organizationId: currentOrganization.id, base: Number(base), current: current.value, back };
}

async function persist(context: Awaited<ReturnType<typeof identityInCurrentOrganization>>, next: DefaultIdentity, success: string) {
  // A base vem do formulario (o que a pessoa viu): mudanca concorrente => PT409, nada sobrescrito.
  const saved = await saveMenuIdentity(context.supabase, { menuId: context.menuId, baseRevision: context.base, identity: next });
  if (saved.status === "CONFIRMED") {
    revalidatePath(`/app/nfc/menus/${context.menuId}`);
    context.back(success);
  }
  if (saved.status === "ABORTED" && saved.reason === "FORBIDDEN") redirect("/app/nfc/menus?status=unavailable");
  context.back(saved.status === "ABORTED" && saved.reason === "CONFLICT" ? "conflito" : saved.status === "ABORTED" && saved.reason === "INVALID" ? "invalido" : "indisponivel");
}

export async function saveIdentityFramingAction(formData: FormData): Promise<void> {
  const context = await identityInCurrentOrganization(formData);
  const part = formData.get("part");
  const framing = parseFramingFields(formData.get("focus_x"), formData.get("focus_y"), formData.get("zoom"));
  if ((part !== "PROFILE" && part !== "COVER") || !framing) return context.back("enquadramento-invalido");
  // Enquadramento so da parte informada; a imagem tem de continuar a mesma que a pessoa ajustou.
  const shown = part === "PROFILE" ? context.current.profile : context.current.cover;
  if (!shown || formData.get("asset_id") !== shown.assetId) return context.back("conflito");
  const next = withFraming(context.current, part, framing);
  if (!next) return context.back("conflito");
  await persist(context, next, "enquadramento-salvo");
}

export async function removeMenuCoverAction(formData: FormData): Promise<void> {
  const context = await identityInCurrentOrganization(formData);
  if (formData.get("confirmation") !== "confirm") return context.back("confirmar-remocao");
  const next = withoutCover(context.current);
  if (!next) return context.back("conflito");
  await persist(context, next, "capa-removida");
}

// ===== M2.2: substituicao por UNIDADE (rascunho) =====
// Modos e enquadramento da unidade numa so gravacao, com a revisao PROPRIA da unidade que a pessoa viu (PT409 se mudou).
// Imagem propria so entra pelo upload (rota com teto proprio); aqui, "propria" exige a imagem que a unidade ja tem.
export async function saveLocationIdentityAction(formData: FormData): Promise<void> {
  const context = await identityInCurrentOrganization(formData);
  const locationId = formData.get("location_id");
  const revision = formData.get("location_revision");
  if (!isOrganizationId(locationId) || typeof revision !== "string" || !revisionPattern.test(revision)) return context.back("invalido");
  // Unidade da empresa ATUAL (RLS do usuario); o banco tambem recusa unidade de outra empresa pela FK composta.
  const location = await context.supabase.from("locations").select("id").eq("id", locationId).eq("organization_id", context.organizationId).maybeSingle();
  if (location.error || !location.data) redirect("/app/nfc/menus?status=unavailable");
  const shown = locationDraft(context.current, locationId);
  if (shown.revision !== Number(revision)) return context.back("conflito");
  let next: LocationDraft | null = shown;
  if (formData.get("intent") === "restore") {
    next = restoreInheritance(shown);
    if (!next) return context.back("unidade-sem-alteracoes");
    return persistLocation(context, next, "unidade-heranca-restaurada");
  }
  for (const part of ["PROFILE", "COVER"] as const) {
    const prefix = part === "PROFILE" ? "profile" : "cover";
    const mode = formData.get(`${prefix}_mode`);
    const current = part === "PROFILE" ? next.profile : next.cover;
    if (mode === "INHERIT" || (mode === "HIDE" && part === "COVER")) {
      next = withLocationMode(next, part, mode);
    } else if (mode === "REPLACE") {
      // So a imagem que a unidade ja tem (a mesma exibida); trocar a imagem e pelo upload.
      if (current.mode !== "REPLACE" || formData.get(`${prefix}_asset_id`) !== current.image.assetId) return context.back("conflito");
      const framing = parseFramingFields(formData.get(`${prefix}_focus_x`), formData.get(`${prefix}_focus_y`), formData.get(`${prefix}_zoom`));
      if (!framing) return context.back("enquadramento-invalido");
      next = withLocationFraming(next, part, framing);
    } else {
      return context.back("invalido");
    }
    if (!next) return context.back("invalido");
  }
  if (JSON.stringify([next.profile, next.cover]) === JSON.stringify([shown.profile, shown.cover])) return context.back("unidade-sem-alteracoes");
  return persistLocation(context, next, "unidade-salva");
}

async function persistLocation(context: Awaited<ReturnType<typeof identityInCurrentOrganization>>, next: LocationDraft, success: string) {
  const saved = await saveLocationIdentity(context.supabase, { menuId: context.menuId, draft: next });
  if (saved.status === "CONFIRMED") {
    revalidatePath(`/app/nfc/menus/${context.menuId}`);
    context.back(success);
  }
  if (saved.status === "ABORTED" && saved.reason === "FORBIDDEN") redirect("/app/nfc/menus?status=unavailable");
  context.back(saved.status === "ABORTED" && saved.reason === "CONFLICT" ? "conflito" : saved.status === "ABORTED" && saved.reason === "INVALID" ? "invalido" : "indisponivel");
}
