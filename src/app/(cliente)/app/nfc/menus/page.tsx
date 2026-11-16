import Link from "next/link";
import { getOrganizationContext } from "@/lib/organizations/context";
import { createClient } from "@/lib/supabase/server";
import { completeList } from "@/lib/admin/complete-list";
import { newMenuIdempotencyKey } from "@/lib/nfc/menus";
import { loadCurrentConfigurations } from "@/lib/nfc/plate-configuration-view";
import { createMenuAction } from "./actions";
import { NfcTabs } from "../tabs";
import { NfcSubmit } from "../submit-button";
import { buttonClass } from "@/components/ui/button";
import { Icon } from "@/components/ui/icons";
import { EmptyState, PageHeader } from "@/components/ui/layout";
import { noticeClass } from "@/components/ui/status";

const messages: Record<string, { text: string; success: boolean }> = {
  unavailable: { text: "Menu indisponível nesta empresa. Selecione a empresa correta ou atualize a página.", success: false },
  invalid: { text: "Pedido inválido. Atualize a página e tente novamente.", success: false },
  "create-failed": { text: "Não foi possível criar o menu. Tente novamente.", success: false },
  "create-unknown": { text: "Não foi possível confirmar a criação. Confira a lista; se o menu não aparecer, use “Criar menu” novamente: a mesma operação é reaproveitada e nunca cria dois menus.", success: false },
};
const keyPattern = /^menu-create-[0-9a-f-]{36}$/;

export default async function MenusPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { loadFailed, currentOrganization } = await getOrganizationContext();
  const search = await searchParams;
  const status = typeof search.status === "string" && Object.hasOwn(messages, search.status) ? search.status : undefined;
  // Pedido incerto reaproveita a MESMA chave (idempotencia); caso contrario, nova intencao.
  const key = status === "create-unknown" && typeof search.key === "string" && keyPattern.test(search.key) ? search.key : newMenuIdempotencyKey("create");
  return (
    <section aria-labelledby="page-title">
      <PageHeader title="NFC" description="Placas NFC e Menus Digitais da empresa.">
        <NfcTabs active="menus" />
      </PageHeader>
      {status && (
        <p role={messages[status].success ? "status" : "alert"} data-testid="menus-feedback"
          className={noticeClass("danger", "mb-8")}>{messages[status].text}</p>
      )}
      {loadFailed || !currentOrganization
        ? <p className={noticeClass("info")}>Selecione uma empresa no cabeçalho para ver os menus.</p>
        : <MenuList organizationId={currentOrganization.id} createKey={key} />}
    </section>
  );
}

async function MenuList({ organizationId, createKey }: { organizationId: string; createKey: string }) {
  const supabase = await createClient();
  const menus = await completeList((from, to) => supabase.from("nfc_menus")
    .select("id, display_name, draft_revision, current_publication_id", { count: "exact" })
    .eq("organization_id", organizationId).order("created_at").order("id").range(from, to));
  if (menus.error) return <p role="alert" className={noticeClass("danger")}>Não foi possível carregar os menus. Tente novamente.</p>;
  // Versao do rascunho publicada por ultimo (para "alteracoes nao publicadas") e placas que usam cada menu agora.
  const publicationIds = menus.data.flatMap(menu => menu.current_publication_id ? [menu.current_publication_id] : []);
  const publications = publicationIds.length
    ? await supabase.from("nfc_menu_publications").select("id, draft_revision").eq("organization_id", organizationId).in("id", publicationIds)
    : { data: [] as { id: string; draft_revision: number }[], error: null };
  const plates = await completeList((from, to) => supabase.from("nfc_plates").select("id, current_configuration_id", { count: "exact" })
    .eq("organization_id", organizationId).order("id").range(from, to));
  const configurations = plates.error ? undefined : await loadCurrentConfigurations(supabase, organizationId,
    plates.data.flatMap(plate => plate.current_configuration_id ? [plate.current_configuration_id] : []));
  const usage = new Map<string, number>();
  for (const view of configurations?.values() ?? []) if (view.mode === "MENU") usage.set(view.menuId, (usage.get(view.menuId) ?? 0) + 1);
  const publishedDraft = new Map((publications.data ?? []).map(p => [p.id, p.draft_revision]));
  return (
    <>
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
      <p className="max-w-2xl text-aux text-graphite-600">
        Menus Digitais da empresa. Edite o rascunho com calma: os visitantes só veem a versão publicada, e cada publicação é confirmada por você.
      </p>
      <form action={createMenuAction} className="shrink-0">
        <input type="hidden" name="idempotency_key" value={createKey} />
        <NfcSubmit pendingLabel="Criando…">Criar menu</NfcSubmit>
      </form>
      </div>
      {menus.data.length === 0 ? (
        <div className="mt-8"><EmptyState icon="menu" title="Nenhum menu criado" testId="menus-empty">
          Crie um menu para reunir os links do estabelecimento em uma única página aberta pela placa NFC ou pelo QR Code.
        </EmptyState></div>
      ) : (
        <ul className="mt-8 overflow-hidden rounded-card border border-graphite-200 bg-white">
          {menus.data.map(menu => {
            const published = menu.current_publication_id ? publishedDraft.get(menu.current_publication_id) : undefined;
            const state = !menu.current_publication_id ? "Nunca publicado"
              : published === menu.draft_revision ? "Publicado" : "Publicado · rascunho com alterações não publicadas";
            const count = usage.get(menu.id) ?? 0;
            return (
              <li key={menu.id} className="grid gap-x-6 gap-y-3 border-b border-graphite-100 px-5 py-5 last:border-b-0 sm:px-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center" data-testid="menu-item">
                <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <p className="font-display text-[1.0625rem] font-semibold break-words text-ink">{menu.display_name ?? "Menu sem nome"}</p>
                </div>
                <p className="mt-1.5 text-aux text-graphite-600" data-testid="menu-state">{state}</p>
                <p className="mt-0.5 text-aux text-graphite-600">{configurations === undefined ? "Placas: informação indisponível no momento"
                  : count === 0 ? "Nenhuma placa usa este menu" : count === 1 ? "1 placa usa este menu" : `${count} placas usam este menu`}</p>
                </div>
                <Link href={`/app/nfc/menus/${menu.id}`} prefetch={false} className={buttonClass({ variant: "secondary", className: "justify-self-start lg:justify-self-end" })}>
                  Editar menu<span className="sr-only"> {menu.display_name ?? "sem nome"}</span><Icon name="arrowRight" className="size-4" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
