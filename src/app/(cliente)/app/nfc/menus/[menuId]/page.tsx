import { notFound } from "next/navigation";
import { getOrganizationContext } from "@/lib/organizations/context";
import { isOrganizationId } from "@/lib/organizations/selection";
import { createClient } from "@/lib/supabase/server";
import { buildEditorView, editorInputFromDraft, readDraftStatus, type SaveState } from "@/lib/nfc/menu-editor";
import { NfcTabs } from "../../tabs";
import { MenuEditor } from "./menu-editor";
import { IdentityImages } from "./identity-images";
import { readMenuIdentity } from "@/lib/nfc/menu-identity-editor";
import { completeList } from "@/lib/admin/complete-list";
import { PageHeader } from "@/components/ui/layout";
import { noticeClass } from "@/components/ui/status";
import { placeColorFromBytes } from "@/lib/nfc/place-color-server";

const messages: Record<string, string> = {
  created: "Menu criado. Preencha o rascunho e salve; nada fica público antes de você publicar.",
  published: "Publicação confirmada. As placas ativas que usam este menu já mostram esta versão.",
};

export default async function MenuEditorPage({ params, searchParams }: {
  params: Promise<{ menuId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { menuId } = await params;
  if (!isOrganizationId(menuId)) notFound();
  const { loadFailed, currentOrganization } = await getOrganizationContext();
  if (loadFailed || !currentOrganization) return <p className={noticeClass("info")}>Selecione uma empresa no cabeçalho para editar menus.</p>;
  const search = await searchParams;
  // Rascunho e revisoes numa unica leitura (nfc_menu_draft_status); RLS/funcao revalidam o vinculo a cada chamada.
  const status = await readDraftStatus(await createClient(), menuId);
  if (status.status === "FORBIDDEN") notFound();
  if (status.status === "ERROR") return <p role="alert" className={noticeClass("danger")}>Não foi possível carregar o menu. Tente novamente.</p>;
  if (status.value.menu.organizationId !== currentOrganization.id) notFound();
  const feedback = typeof search.status === "string" && Object.hasOwn(messages, search.status) ? messages[search.status] : null;
  // Revisao do rascunho que originou a versao publicada (publicacao imutavel): permite dizer se o rascunho salvo difere dela.
  const publication = status.value.menu.currentPublicationId ? await (await createClient()).from("nfc_menu_publications")
    .select("draft_revision").eq("id", status.value.menu.currentPublicationId).maybeSingle() : null;
  const publishedDraftRevision = publication?.data?.draft_revision ?? null;
  // Foto e capa do rascunho (M2.0): leitura propria (nfc_menu_identity_status), revalidada no banco.
  const identity = await readMenuIdentity(await createClient(), menuId);
  const identityStatus = typeof search.identidade === "string" ? search.identidade : null;
  // Unidades da empresa ATUAL (RLS do usuario) para a identidade por unidade (M2.2).
  const units = await completeList(async (from, to) => (await createClient()).from("locations").select("id, name", { count: "exact" })
    .eq("organization_id", currentOrganization.id).order("name").order("id").range(from, to));
  // Etapa 4: SUGESTAO de cor a partir da foto de perfil (ou da capa) do RASCUNHO, lida com o JWT do usuario. Nunca e
  // aplicada sozinha: o estabelecimento confirma no editor e a publicacao congela o trio escolhido.
  const suggestedAccent = identity.status === "OK" ? await draftSuggestion(currentOrganization.id,
    [identity.value.profile?.assetId, identity.value.cover?.assetId].filter((id): id is string => typeof id === "string")) : null;
  const initialState: SaveState = { status: "IDLE", draftRevision: status.value.menu.draftRevision, submitted: null, saved: null, errors: [],
    view: buildEditorView(status.value) };
  return (
    <section aria-labelledby="page-title">
      <PageHeader eyebrow="Menu Digital" title={status.value.draft.displayName ?? "Menu sem nome"} back={{ href: "/app/nfc/menus", label: "Voltar para os menus" }}>
        <NfcTabs active="menus" />
      </PageHeader>
      {feedback && <p role="status" data-testid="editor-feedback" className={noticeClass("success", "mb-6")}>{feedback}</p>}
      <IdentityImages menuId={menuId} identity={identity.status === "OK" ? identity.value : null} status={identityStatus}
        locations={units.error ? null : units.data.map((u) => ({ id: u.id as string, name: u.name as string }))} />
      <MenuEditor menuId={menuId} initialInput={editorInputFromDraft(status.value.draft)} initialState={initialState}
        published={status.value.menu.currentPublicationId !== null} publishedDraftRevision={publishedDraftRevision} suggestedAccent={suggestedAccent} />
    </section>
  );
}

async function draftSuggestion(organizationId: string, assetIds: string[]): Promise<string | null> {
  const supabase = await createClient();
  for (const assetId of assetIds) {
    const asset = await supabase.from("nfc_identity_assets").select("format").eq("id", assetId).eq("organization_id", organizationId).maybeSingle();
    if (asset.error || !asset.data) continue;
    const extension = asset.data.format === "jpeg" ? "jpg" : asset.data.format;
    const file = await supabase.storage.from("nfc-identity-masters").download(`${organizationId}/${assetId}/master.${extension}`);
    if (file.error || !file.data) continue;
    const color = await placeColorFromBytes(await file.data.arrayBuffer());
    if (color) return color;
  }
  return null;
}
