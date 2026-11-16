import { notFound } from "next/navigation";
import { getOrganizationContext } from "@/lib/organizations/context";
import { isOrganizationId } from "@/lib/organizations/selection";
import { createClient } from "@/lib/supabase/server";
import { buildEditorView, editorInputFromDraft, readDraftStatus, type SaveState } from "@/lib/nfc/menu-editor";
import { NfcTabs } from "../../tabs";
import { MenuEditor } from "./menu-editor";
import { PageHeader } from "@/components/ui/layout";
import { noticeClass } from "@/components/ui/status";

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
  const initialState: SaveState = { status: "IDLE", draftRevision: status.value.menu.draftRevision, submitted: null, saved: null, errors: [],
    view: buildEditorView(status.value) };
  return (
    <section aria-labelledby="page-title">
      <PageHeader eyebrow="Menu Digital" title={status.value.draft.displayName ?? "Menu sem nome"} back={{ href: "/app/nfc/menus", label: "Voltar para os menus" }}>
        <NfcTabs active="menus" />
      </PageHeader>
      {feedback && <p role="status" data-testid="editor-feedback" className={noticeClass("success", "mb-6")}>{feedback}</p>}
      <MenuEditor menuId={menuId} initialInput={editorInputFromDraft(status.value.draft)} initialState={initialState}
        published={status.value.menu.currentPublicationId !== null} publishedDraftRevision={publishedDraftRevision} />
    </section>
  );
}
