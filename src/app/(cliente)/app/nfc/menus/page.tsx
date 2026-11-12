import Link from "next/link";
import { getOrganizationContext } from "@/lib/organizations/context";
import { createClient } from "@/lib/supabase/server";
import { completeList } from "@/lib/admin/complete-list";
import { newMenuIdempotencyKey } from "@/lib/nfc/menus";
import { loadCurrentConfigurations } from "@/lib/nfc/plate-configuration-view";
import { createMenuAction } from "./actions";
import { NfcTabs } from "../tabs";
import { NfcSubmit } from "../submit-button";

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
      <p className="text-xs font-semibold uppercase tracking-widest text-teal-800">ADSCOM Dashboard</p>
      <h1 id="page-title" className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">NFC</h1>
      <NfcTabs active="menus" />
      {status && (
        <p role={messages[status].success ? "status" : "alert"} data-testid="menus-feedback"
          className="mt-6 rounded-lg border border-red-200 bg-white p-4 text-sm text-red-800">{messages[status].text}</p>
      )}
      {loadFailed || !currentOrganization
        ? <p className="mt-6 text-slate-600">Selecione uma empresa no cabeçalho para ver os menus.</p>
        : <MenuList organizationId={currentOrganization.id} createKey={key} />}
    </section>
  );
}

async function MenuList({ organizationId, createKey }: { organizationId: string; createKey: string }) {
  const supabase = await createClient();
  const menus = await completeList((from, to) => supabase.from("nfc_menus")
    .select("id, display_name, draft_revision, current_publication_id", { count: "exact" })
    .eq("organization_id", organizationId).order("created_at").order("id").range(from, to));
  if (menus.error) return <p role="alert" className="mt-8 text-red-700">Não foi possível carregar os menus. Tente novamente.</p>;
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
      <p className="mt-4 max-w-2xl text-sm text-slate-600">
        Menus Digitais da empresa. Edite o rascunho com calma: os visitantes só veem a versão publicada, e cada publicação é confirmada por você.
      </p>
      <form action={createMenuAction} className="mt-6">
        <input type="hidden" name="idempotency_key" value={createKey} />
        <NfcSubmit pendingLabel="Criando…">Criar menu</NfcSubmit>
      </form>
      {menus.data.length === 0 ? (
        <div className="mt-8 rounded-xl border border-slate-200 bg-white p-6 sm:p-8" data-testid="menus-empty">
          <p className="font-medium text-slate-800">Nenhum menu criado</p>
          <p className="mt-2 max-w-2xl leading-relaxed text-slate-600">Crie um menu para reunir os links do estabelecimento em uma única página aberta pela placa NFC ou pelo QR Code.</p>
        </div>
      ) : (
        <ul className="mt-6 space-y-4">
          {menus.data.map(menu => {
            const published = menu.current_publication_id ? publishedDraft.get(menu.current_publication_id) : undefined;
            const state = !menu.current_publication_id ? "Nunca publicado"
              : published === menu.draft_revision ? "Publicado" : "Publicado · rascunho com alterações não publicadas";
            const count = usage.get(menu.id) ?? 0;
            return (
              <li key={menu.id} className="rounded-xl border border-slate-200 bg-white p-6" data-testid="menu-item">
                <p className="break-words font-medium text-slate-900">{menu.display_name ?? "Menu sem nome"}</p>
                <p className="mt-1 text-sm text-slate-600" data-testid="menu-state">{state}</p>
                <p className="mt-1 text-sm text-slate-600">{configurations === undefined ? "Placas: informação indisponível no momento"
                  : count === 0 ? "Nenhuma placa usa este menu" : count === 1 ? "1 placa usa este menu" : `${count} placas usam este menu`}</p>
                <Link href={`/app/nfc/menus/${menu.id}`} prefetch={false}
                  className="mt-4 inline-flex min-h-11 items-center rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-medium text-teal-800 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-teal-700">
                  Editar menu<span className="sr-only"> {menu.display_name ?? "sem nome"}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
