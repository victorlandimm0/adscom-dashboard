"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getOrganizationContext } from "@/lib/organizations/context";
import { isOrganizationId } from "@/lib/organizations/selection";
import { createClient } from "@/lib/supabase/server";
import { createMenu, publishMenu, saveMenuDraft } from "@/lib/nfc/menus";
import { buildEditorView, editorInputFromDraft, parseEditorPayload, readDraftStatus, submittedInput, type SaveState } from "@/lib/nfc/menu-editor";

// Cada action reaplica sessao, papel, vinculo e empresa ATUAL (o layout nao e barreira). IDs do formulario
// nao autorizam: o menu precisa pertencer a empresa atual e o banco revalida tudo (RLS e funcoes).
async function menuInCurrentOrganization(rawMenuId: FormDataEntryValue | null) {
  if (!isOrganizationId(rawMenuId)) return null;
  const { loadFailed, currentOrganization } = await getOrganizationContext();
  if (loadFailed || !currentOrganization) return null;
  const supabase = await createClient();
  const result = await supabase.from("nfc_menus").select("id").eq("id", rawMenuId).eq("organization_id", currentOrganization.id).maybeSingle();
  if (result.error || !result.data) return null;
  return { supabase, menuId: result.data.id as string };
}

const idempotencyPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const revision = (value: FormDataEntryValue | null, min: number) => {
  const parsed = typeof value === "string" && /^[0-9]{1,16}$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(parsed) && parsed >= min ? parsed : null;
};

export async function createMenuAction(formData: FormData): Promise<void> {
  const { loadFailed, currentOrganization } = await getOrganizationContext();
  if (loadFailed || !currentOrganization) redirect("/app/nfc/menus?status=unavailable");
  const key = formData.get("idempotency_key");
  if (typeof key !== "string" || !idempotencyPattern.test(key)) redirect("/app/nfc/menus?status=invalid");
  const result = await createMenu(await createClient(), { organizationId: currentOrganization.id, idempotencyKey: key });
  // Resultado incerto: a mesma chave volta ao formulario; reenviar reconcilia sem criar outro menu.
  if (result.status === "UNKNOWN") redirect(`/app/nfc/menus?status=create-unknown&key=${encodeURIComponent(key)}`);
  if (result.status !== "CONFIRMED") redirect(`/app/nfc/menus?status=${result.reason === "FORBIDDEN" ? "unavailable" : "create-failed"}`);
  revalidatePath("/app/nfc/menus");
  redirect(`/app/nfc/menus/${result.menu.id}?status=created`);
}

// Salvar rascunho: substituicao completa com a revisao-base. Nao redireciona: o resultado volta ao editor, que
// preserva o texto local (inclusive em conflito). A publicacao vigente nao muda.
export async function saveMenuDraftAction(previous: SaveState, formData: FormData): Promise<SaveState> {
  const submitted = submittedInput(formData.get("content"));
  const keep = (status: SaveState["status"], errors: SaveState["errors"] = []): SaveState =>
    ({ status, draftRevision: previous.draftRevision, submitted, saved: null, errors, view: previous.view });
  const context = await menuInCurrentOrganization(formData.get("menu_id"));
  if (!context) return keep("FORBIDDEN");
  const baseRevision = revision(formData.get("base_revision"), 1);
  if (baseRevision === null) return keep("INVALID", [{ field: "buttons" }]);
  const parsed = parseEditorPayload(formData.get("content"));
  if ("errors" in parsed) return { ...keep("INVALID", parsed.errors), draftRevision: baseRevision };
  const result = await saveMenuDraft(context.supabase, { menuId: context.menuId, baseRevision, content: parsed.content });
  if (result.status === "CONFIRMED") {
    const fresh = await readDraftStatus(context.supabase, context.menuId);
    revalidatePath("/app/nfc/menus");
    // Situacao do rascunho salvo (avisos e impedimentos) relida do banco; o texto local passa a ser o salvo.
    if (fresh.status === "OK" && fresh.value.menu.draftRevision === result.menu.draftRevision) {
      return { status: "SAVED", draftRevision: result.menu.draftRevision, submitted: null, saved: editorInputFromDraft(fresh.value.draft), errors: [],
        view: buildEditorView(fresh.value) };
    }
    return { status: "SAVED", draftRevision: result.menu.draftRevision, submitted: null, saved: null, errors: [], view: previous.view };
  }
  if (result.status === "UNKNOWN") return { ...keep("UNKNOWN"), draftRevision: baseRevision };
  const status = result.reason === "REVISION_CONFLICT" ? "CONFLICT" : result.reason === "FORBIDDEN" ? "FORBIDDEN"
    : result.reason === "INVALID_REQUEST" ? "INVALID" : "ERROR";
  return { ...keep(status, status === "INVALID" ? [{ field: "buttons" }] : []), draftRevision: baseRevision };
}

// Publicar: somente com confirmacao explicita e EXATAMENTE as revisoes apresentadas na revisao (rascunho,
// publicacao vigente e alcance). Qualquer mudanca desde entao => PT409 => nova revisao. Nunca publica dados novos
// que o usuario nao viu.
export async function publishMenuAction(formData: FormData): Promise<void> {
  const rawMenuId = formData.get("menu_id");
  const context = await menuInCurrentOrganization(rawMenuId);
  if (!context) redirect("/app/nfc/menus?status=unavailable");
  const path = `/app/nfc/menus/${context.menuId}/publicar`;
  if (formData.get("confirmation") !== "confirm") redirect(`${path}?status=confirmation-required`);
  const request = { menuId: context.menuId, baseDraftRevision: revision(formData.get("base_draft_revision"), 1) ?? -1,
    basePublicationRevision: revision(formData.get("base_publication_revision"), 0) ?? -1,
    baseScopeRevision: revision(formData.get("base_scope_revision"), 0) ?? -1,
    baseIdentityRevision: revision(formData.get("base_identity_revision"), 1) ?? -1,
    baseLocationIdentityRevision: revision(formData.get("base_location_identity_revision"), 0) ?? -1,
    idempotencyKey: String(formData.get("idempotency_key") ?? "") };
  const result = await publishMenu(context.supabase, request);
  if (result.status === "UNKNOWN") {
    const search = new URLSearchParams({ unknown: "1", key: request.idempotencyKey, d: String(request.baseDraftRevision),
      p: String(request.basePublicationRevision), s: String(request.baseScopeRevision), i: String(request.baseIdentityRevision),
      l: String(request.baseLocationIdentityRevision) });
    redirect(`${path}?${search}`);
  }
  if (result.status === "CONFIRMED") {
    revalidatePath("/app/nfc/menus");
    redirect(`/app/nfc/menus/${context.menuId}?status=published`);
  }
  const status = { REVISION_CONFLICT: "changed", NOT_PUBLISHABLE: "not-publishable", DESTINATION_BLOCKED: "blocked",
    INVALID_REQUEST: "invalid", IDEMPOTENCY_CONFLICT: "changed", FORBIDDEN: "unavailable" }[result.reason as string] ?? "failed";
  redirect(status === "unavailable" ? "/app/nfc/menus?status=unavailable" : `${path}?status=${status}`);
}
