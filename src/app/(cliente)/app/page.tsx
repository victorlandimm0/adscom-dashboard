import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { getOrganizationContext } from "@/lib/organizations/context";
import { createClient } from "@/lib/supabase/server";
import { completeList } from "@/lib/admin/complete-list";
import { loadCurrentConfigurations } from "@/lib/nfc/plate-configuration-view";
import { buildOverview, type Overview, type OverviewMenu, type OverviewPlate } from "@/lib/dashboard/overview";
import { Steps } from "@/components/ui/brand";
import { fillActionClass, FillLayer } from "@/components/ui/button";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon, type IconName } from "@/components/ui/icons";
import { noticeClass } from "@/components/ui/status";
import { OpenOrganizationSelector } from "./organization-switcher";

// Visão geral (V11, composição híbrida A1 + A2 homologada): faixa editorial com UMA próxima ação
// contextual e cartões com contagens reais do NFC da empresa atual. Leituras pelo cliente da sessão
// (RLS), as mesmas das telas de NFC. Nada é publicado aqui: a ação leva às telas existentes.

const upcoming = ["ADSCOM Agent", "ADSCOM Solutions"];

export default async function AppPage({ searchParams }: {
  searchParams: Promise<{ logout?: string; selection?: string }>;
}) {
  // A página também valida sessão/contexto; o layout não é a barreira de autorização.
  const { isAdmin, loadFailed, organizations, currentOrganization } = await getOrganizationContext();
  const params = await searchParams;
  return (
    <>
      {params.logout === "failed" && <p role="alert" className={noticeClass("danger", "mb-8")}>Não foi possível sair. Tente novamente.</p>}
      {params.selection === "failed" && <p role="alert" className={noticeClass("danger", "mb-8")}>Não foi possível selecionar a empresa. Escolha uma empresa disponível e tente novamente.</p>}
      <section aria-labelledby="page-title">
        <h1 id="page-title" className="font-display text-[1.75rem] leading-[1.08] font-bold tracking-[-0.035em] text-ink sm:text-h1">Visão geral</h1>

        {!loadFailed && !currentOrganization && organizations.length > 1 && (
          <NextStep label="Primeiro passo" title="Escolha a empresa que você quer acompanhar."
            text="A Visão geral mostra as placas e os menus da empresa selecionada."
            action={<OpenOrganizationSelector className={fillActionClass({ tone: "light" })}><FillLayer />Selecionar empresa<Icon name="building" className="size-4" /></OpenOrganizationSelector>} />
        )}

        {!loadFailed && currentOrganization && (
          <Suspense fallback={<OverviewSkeleton />}>
            <OverviewContent organizationId={currentOrganization.id} />
          </Suspense>
        )}

        <ProductsAhead />

        {isAdmin && currentOrganization && (
          <div className="mt-4 flex flex-col gap-1 rounded-card border border-cobalt-100 bg-cobalt-50 px-4 py-3 text-aux text-graphite-700 sm:flex-row sm:items-center sm:gap-3 sm:py-2 sm:pr-2 sm:pl-5">
            <span className="flex items-center gap-2.5"><Icon name="shield" className="size-[1.0625rem] text-cobalt-500" />Você entrou como administrador ADSCOM.</span>
            <ActionLink href={`/admin/empresas/${currentOrganization.id}`} className="sm:ml-auto sm:px-3">Abrir esta empresa na administração</ActionLink>
          </div>
        )}
      </section>
    </>
  );
}

async function loadOverview(organizationId: string): Promise<Overview> {
  const supabase = await createClient();
  // O filtro define o contexto; a RLS reaplica vínculo/papel atual a cada consulta.
  const [menus, plates] = await Promise.all([
    completeList((from, to) => supabase.from("nfc_menus").select("id, draft_revision, current_publication_id", { count: "exact" })
      .eq("organization_id", organizationId).order("created_at").order("id").range(from, to)),
    completeList((from, to) => supabase.from("nfc_plates").select("id, status, current_configuration_id", { count: "exact" })
      .eq("organization_id", organizationId).order("created_at").order("id").range(from, to)),
  ]);

  let menuInput: OverviewMenu[] | null = null;
  if (!menus.error) {
    const publicationIds = menus.data.flatMap(menu => menu.current_publication_id ? [menu.current_publication_id] : []);
    const publications = publicationIds.length
      ? await supabase.from("nfc_menu_publications").select("id, draft_revision").eq("organization_id", organizationId).in("id", publicationIds)
      : { data: [] as { id: string; draft_revision: number }[], error: null };
    if (!publications.error && publications.data) {
      const published = new Map(publications.data.map(publication => [publication.id, publication.draft_revision]));
      // Publicação vigente que não pôde ser lida não é tratada como "nunca publicado": a leitura falhou.
      if (publicationIds.every(id => published.has(id))) {
        menuInput = menus.data.map(menu => ({ id: menu.id, draftRevision: menu.draft_revision,
          publishedDraftRevision: menu.current_publication_id ? published.get(menu.current_publication_id) ?? null : null }));
      }
    }
  }

  let plateInput: OverviewPlate[] | null = null;
  if (!plates.error) {
    const configurationIds = plates.data.flatMap(plate => plate.current_configuration_id ? [plate.current_configuration_id] : []);
    const configurations = configurationIds.length ? await loadCurrentConfigurations(supabase, organizationId, configurationIds) : new Map();
    plateInput = plates.data.map(plate => ({
      status: plate.status,
      destination: !plate.current_configuration_id ? null
        : configurations?.get(plate.current_configuration_id)?.mode ?? "UNKNOWN",
    }));
  }
  return buildOverview({ menus: menuInput, plates: plateInput });
}

async function OverviewContent({ organizationId }: { organizationId: string }) {
  const overview = await loadOverview(organizationId);
  const { next, menus, plates, destinations } = overview;
  // Cada destino aparece uma vez: o link do cartão some quando a ação principal já leva ao mesmo lugar.
  const cardLink = (href: string, label: string) => next.cta.href === href ? undefined : { href, label };
  return (
    <>
      <NextStep label={next.kind === "unavailable" ? "Indisponível" : "Próximo passo"} title={next.title} text={next.text} alert={next.kind === "unavailable"}
        action={<Link href={next.cta.href} prefetch={false} className={fillActionClass({ tone: "light" })}><FillLayer />{next.cta.label}<Icon name="arrowRight" className="size-4" /></Link>} />

      <SectionTitle title="ADSCOM NFC" status="Em uso" />
      <ul className="grid gap-3 sm:gap-4 lg:grid-cols-3">
        <StatusCard icon="menu" title="Menu Digital" highlight={next.kind === "review-draft" || next.kind === "review-changes" || next.kind === "create-menu"}
          badge={!menus ? undefined : menus.total === 0 ? undefined : menus.neverPublished > 0 ? "Rascunho" : menus.pendingChanges > 0 ? "Alterações" : "Publicado"}
          link={cardLink("/app/nfc/menus", "Abrir menus")}>
          {!menus ? <Unavailable /> : menus.total === 0 ? (
            <Empty title="Nenhum menu ainda">Crie o primeiro menu na lista de menus e reúna os links do estabelecimento.</Empty>
          ) : (
            <Count value={menus.total} unit={menus.total === 1 ? "menu" : "menus"} rows={[
              { label: "Nunca publicados", value: menus.neverPublished, dot: "border border-dashed border-graphite-600" },
              { label: "Alterações pendentes", value: menus.pendingChanges, dot: "border border-graphite-600" },
              { label: "Publicados", value: menus.published, dot: "bg-ink" },
            ]} />
          )}
        </StatusCard>

        <StatusCard icon="plate" title="Placas NFC" link={cardLink("/app/nfc", "Ver placas")}>
          {!plates ? <Unavailable /> : plates.total === 0 ? (
            <Empty title="Nenhuma placa ainda">A equipe ADSCOM cadastra e ativa as placas da sua empresa. Elas aparecem aqui com o estado de cada uma.</Empty>
          ) : (
            <Count value={plates.total} unit={plates.total === 1 ? "placa" : "placas"} rows={[
              { label: "Ativas", value: plates.active, dot: "bg-cobalt-500" },
              { label: "Preparadas", value: plates.prepared, dot: "border border-graphite-600" },
              { label: "Inativas", value: plates.inactive, dot: "bg-graphite-300" },
            ]} />
          )}
        </StatusCard>

        <StatusCard icon="link" title="Destinos das placas" note={plates?.total === 0 ? "Disponível quando houver placas." : "O destino é escolhido na página de cada placa."}>
          {!plates ? <Unavailable /> : plates.total === 0 ? (
            <Empty title="Sem destinos publicados">Cada placa abre o Menu Digital ou um link direto. O destino é escolhido na página da placa.</Empty>
          ) : !destinations ? <Unavailable /> : (
            <Count value={destinations.menu + destinations.direct} unit={destinations.menu + destinations.direct === 1 ? "placa com destino" : "placas com destino"} rows={[
              { label: "Abrem o Menu Digital", value: destinations.menu, dot: "bg-ink" },
              { label: "Abrem um link direto", value: destinations.direct, dot: "border border-graphite-600" },
              { label: "Sem destino publicado", value: destinations.none, dot: "bg-graphite-300" },
            ]} />
          )}
        </StatusCard>
      </ul>
    </>
  );
}

function NextStep({ label, title, text, action, alert = false }: { label: string; title: string; text: string; action: ReactNode; alert?: boolean }) {
  return (
    <section aria-labelledby="next-step-title" className="relative mt-6 overflow-hidden rounded-panel bg-ink px-5 pt-6 pb-5 text-paper sm:mt-8 sm:px-10 sm:py-10 lg:px-12">
      <Steps className="pointer-events-none absolute top-8 right-10 hidden h-32 w-40 text-cobalt-500 lg:block" />
      <div className="relative grid gap-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end lg:gap-10">
        <div className="max-w-2xl" role={alert ? "alert" : undefined}>
          <p className="flex items-center gap-2 text-aux font-semibold text-graphite-300">
            <span aria-hidden="true" className={cx("size-1.5 rounded-full", alert ? "bg-danger-200" : "bg-lime")} />{label}
          </p>
          <h2 id="next-step-title" className="mt-3 font-display text-[1.75rem] leading-[1.06] font-bold tracking-[-0.035em] text-balance sm:text-[2.5rem] lg:text-[2.75rem]">{title}</h2>
          <p className="mt-3 max-w-[46ch] text-aux text-graphite-300 sm:mt-4 sm:text-body">{text}</p>
        </div>
        <div className="relative [&>*]:w-full sm:[&>*]:w-auto">{action}</div>
      </div>
    </section>
  );
}

function SectionTitle({ title, status }: { title: string; status?: string }) {
  return (
    <div className="mt-10 mb-3 flex items-center gap-3 sm:mt-12 sm:mb-4">
      <h2 className="font-display text-[1.1875rem] font-semibold tracking-[-0.01em] whitespace-nowrap">{title}</h2>
      {status && (
        <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-graphite-200 bg-white px-2.5 text-xs font-semibold">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-lime ring-[1.5px] ring-ink" />{status}
        </span>
      )}
      <span aria-hidden="true" className="h-px flex-1 bg-graphite-200" />
    </div>
  );
}

function StatusCard({ icon, title, badge, highlight = false, link, note, children }: {
  icon: IconName; title: string; badge?: string; highlight?: boolean;
  link?: { href: string; label: string }; note?: string; children: ReactNode;
}) {
  return (
    <li className={cx("flex flex-col rounded-card border border-graphite-200 bg-white p-5 sm:p-6", highlight && "shadow-[inset_0_3px_0_var(--color-cobalt-500)]")}>
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-field bg-paper"><Icon name={icon} className="size-[1.125rem]" /></span>
        <h3 className="font-display text-base font-semibold">{title}</h3>
        {badge && <span className="ml-auto inline-flex h-6 items-center rounded-full border border-dashed border-graphite-600 px-2.5 text-xs font-semibold whitespace-nowrap text-graphite-700">{badge}</span>}
      </div>
      <div className="mt-5 flex-1 sm:mt-6">{children}</div>
      <div className="mt-4 flex min-h-11 items-center border-t border-graphite-100 pt-3">
        {link ? <ActionLink href={link.href}>{link.label}</ActionLink> : note ? <p className="text-xs text-graphite-600">{note}</p> : null}
      </div>
    </li>
  );
}

function Count({ value, unit, rows }: { value: number; unit: string; rows: { label: string; value: number; dot: string }[] }) {
  return (
    <>
      <p className="flex items-baseline gap-2"><span className="font-display text-[2.5rem] leading-none font-bold tracking-[-0.04em] tabular-nums sm:text-[2.75rem]">{value}</span><span className="text-aux text-graphite-600">{unit}</span></p>
      <dl className="mt-4 border-t border-graphite-100 sm:mt-5">
        {rows.map(row => (
          <div key={row.label} className="flex min-h-10 items-center gap-2.5 border-b border-graphite-100 text-aux text-graphite-700">
            <span aria-hidden="true" className={cx("size-2 shrink-0 rounded-full", row.dot)} />
            <dt>{row.label}</dt>
            <dd className="ml-auto font-semibold text-ink tabular-nums">{row.value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <p className="font-display text-[1.1875rem] leading-tight font-semibold tracking-[-0.02em] sm:text-[1.375rem]">{title}</p>
      <p className="mt-2 max-w-[38ch] text-aux text-graphite-600">{children}</p>
    </div>
  );
}

function Unavailable() {
  return <p className="text-aux text-graphite-600">Informação indisponível no momento.</p>;
}

function ActionLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  return (
    <Link href={href} prefetch={false} className={cx(focusRing, "group inline-flex min-h-11 items-center gap-1.5 rounded-md text-aux font-semibold text-ink", className)}>
      <span className="bg-[linear-gradient(currentColor,currentColor)] bg-[length:0_1px] bg-[position:0_100%] bg-no-repeat pb-0.5 transition-[background-size] duration-200 ease-out-soft group-hover:bg-[length:100%_1px]">{children}</span>
      <Icon name="arrowRight" className="size-4 transition-transform duration-200 ease-out-soft group-hover:translate-x-0.5 group-hover:text-cobalt-500" />
    </Link>
  );
}

function ProductsAhead() {
  return (
    <>
      <SectionTitle title="Próximos produtos" />
      <ul className="grid gap-3 sm:grid-cols-2 sm:gap-4">
        {upcoming.map(name => (
          <li key={name} className="flex min-h-16 items-center gap-3 rounded-card border border-dashed border-graphite-300 px-4 sm:px-6">
            <span className="font-display text-[0.9375rem] font-semibold whitespace-nowrap sm:text-base">{name}</span>
            <span className="ml-auto inline-flex h-6 items-center rounded-full border border-graphite-200 bg-white px-2.5 text-xs font-semibold whitespace-nowrap text-graphite-600">Em preparação</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function OverviewSkeleton() {
  return (
    <div aria-busy="true" aria-live="polite">
      <p className="sr-only">Carregando o estado do NFC…</p>
      <div aria-hidden="true" className="mt-6 h-52 rounded-panel bg-graphite-200 motion-safe:animate-pulse sm:mt-8 sm:h-60" />
      <div aria-hidden="true" className="mt-10 grid gap-3 sm:mt-12 sm:gap-4 lg:grid-cols-3">
        {[0, 1, 2].map(index => <div key={index} className="h-56 rounded-card border border-graphite-200 bg-white motion-safe:animate-pulse" />)}
      </div>
    </div>
  );
}
