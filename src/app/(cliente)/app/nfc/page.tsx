import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { getOrganizationContext } from "@/lib/organizations/context";
import { createClient } from "@/lib/supabase/server";
import { plateStatusLabel } from "@/lib/nfc/status";
import { configurationMessages } from "@/lib/nfc/plate-configuration-flow";
import { describeConfiguration } from "@/lib/nfc/plate-configuration-view";
import { parsePlateListParams, plateListHref, PAGE_SIZE, type PlateListParams, type PlateStateFilter } from "@/lib/nfc/plate-list-params";
import { loadPlatePage, type PlatePage, type PlateRow } from "@/lib/nfc/plate-list-query";
import { NfcTabs } from "./tabs";
import { cx, focusRing } from "@/components/ui/cx";
import { fieldClass } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { PageHeader } from "@/components/ui/layout";
import { Badge, noticeClass } from "@/components/ui/status";
import { plateStatusTone } from "@/components/ui/nfc";

// Lista de placas (V12, incremento 1, direção A "Lista operacional"): busca, filtros combináveis e
// paginação no servidor, 25 por página. Estado da placa e destino publicado em colunas separadas.
// Somente leitura: cadastro, ativação e configuração continuam nas telas próprias.

const stateFilters: { value: PlateStateFilter; label: string; count: keyof NonNullable<PlatePage["counts"]> }[] = [
  { value: "todas", label: "Todas", count: "todas" },
  { value: "ativas", label: "Ativas", count: "ativas" },
  { value: "preparadas", label: "Preparadas", count: "preparadas" },
  { value: "inativas", label: "Inativas", count: "inativas" },
];
const chip = (active: boolean) => cx(focusRing,
  "inline-flex min-h-11 items-center gap-2 rounded-full border bg-white px-4 text-aux font-semibold whitespace-nowrap transition-colors duration-150",
  active ? "border-ink text-ink shadow-[inset_0_0_0_1px_var(--color-ink)]" : "border-graphite-200 text-graphite-700 hover:border-graphite-500");

export default async function NfcPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // A página valida sessão/contexto; o layout não é a barreira de autorização.
  const { loadFailed, currentOrganization, organizations } = await getOrganizationContext();
  const search = await searchParams;
  const { status } = search;
  const params = parsePlateListParams(search);
  const feedback = status === "unavailable"
    ? <p role="alert" data-testid="configuration-feedback" className={noticeClass("danger", "mt-6")}>{configurationMessages.unavailable.text}</p>
    : null;
  return (
    <section aria-labelledby="page-title">
      <PageHeader title="NFC" description="Placas NFC e Menus Digitais da empresa." />
      {!loadFailed && currentOrganization ? (
        <Suspense key={JSON.stringify(params)} fallback={<><Tabs feedback={feedback} /><ListSkeleton /></>}>
          <PlateList organizationId={currentOrganization.id} params={params} feedback={feedback} />
        </Suspense>
      ) : (
        <>
          <Tabs feedback={feedback} />
          {!loadFailed && organizations.length > 1 && <p className={noticeClass("info", "mt-6")}>Selecione uma empresa no cabeçalho para ver as placas.</p>}
        </>
      )}
    </section>
  );
}

// Abas logo abaixo do cabeçalho (sem somar margens) e o feedback da tela, quando houver.
function Tabs({ feedback, plates, menus }: { feedback: ReactNode; plates?: number | null; menus?: number | null }) {
  return <><div className="-mt-10"><NfcTabs active="plates" plates={plates} menus={menus} /></div>{feedback}</>;
}

async function PlateList({ organizationId, params, feedback }: { organizationId: string; params: PlateListParams; feedback: ReactNode }) {
  const data = await loadPlatePage(await createClient(), organizationId, params);
  if (data === "error") return (
    <>
      <Tabs feedback={feedback} />
      <p role="alert" className={noticeClass("danger", "mt-6")}>Não foi possível carregar as placas. Tente novamente.</p>
    </>
  );
  const filtered = params.estado !== "todas" || params.semDestino || params.q !== "";
  const tabs = <Tabs feedback={feedback} plates={data.companyTotal} menus={data.menusTotal} />;

  if (data.companyTotal === 0 && !filtered) return (
    <>
      {tabs}
      <div className="mt-8 flex flex-col items-center rounded-card border border-graphite-200 bg-white px-6 py-12 text-center sm:py-14">
        <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-card bg-ink text-paper"><Icon name="plate" className="size-6" /></span>
        <h2 className="mt-5 font-display text-[1.375rem] font-semibold tracking-[-0.02em]">Nenhuma placa por enquanto</h2>
        <p className="mt-2 max-w-[46ch] text-aux text-graphite-600">As placas NFC são cadastradas e ativadas pela equipe ADSCOM. Quando chegarem, elas aparecem aqui com o estado e o destino de cada uma.</p>
        <Link href="/app/nfc/menus" prefetch={false}
          className={cx(focusRing, "mt-6 inline-flex min-h-11 items-center gap-2 rounded-full border border-graphite-300 bg-white px-5 text-aux font-semibold text-ink hover:border-ink")}>
          Preparar o Menu Digital<Icon name="arrowRight" className="size-4" />
        </Link>
      </div>
    </>
  );

  const first = data.total === 0 ? 0 : (data.page - 1) * PAGE_SIZE + 1;
  const last = Math.min(data.page * PAGE_SIZE, data.total);
  return (
    <>
      {tabs}
      <div className="mt-6 flex flex-col gap-3 xl:flex-row xl:items-center">
        <nav aria-label="Filtrar placas" className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
          <ul className="flex w-max items-center gap-2 xl:w-auto xl:flex-wrap">
            {stateFilters.map(filter => {
              const active = params.estado === filter.value;
              return (
                <li key={filter.value}>
                  <Link href={plateListHref({ estado: filter.value }, params)} prefetch={false} aria-current={active ? "true" : undefined} className={chip(active)}>
                    {filter.label}{data.counts && <span className="text-graphite-600 tabular-nums">{data.counts[filter.count]}</span>}
                  </Link>
                </li>
              );
            })}
            <li aria-hidden="true" className="mx-1 h-6 w-px bg-graphite-200" />
            <li>
              <Link href={plateListHref({ semDestino: !params.semDestino }, params)} prefetch={false} aria-current={params.semDestino ? "true" : undefined} className={chip(params.semDestino)}>
                <Icon name={params.semDestino ? "check" : "alert"} className="size-4" />Sem destino
                {data.counts && <span className="text-graphite-600 tabular-nums">{data.counts.semDestino}</span>}
              </Link>
            </li>
          </ul>
        </nav>
        <form method="get" action="/app/nfc" role="search" className="flex items-center gap-2 xl:ml-auto xl:w-80">
          {params.estado !== "todas" && <input type="hidden" name="estado" value={params.estado} />}
          {params.semDestino && <input type="hidden" name="destino" value="sem" />}
          <label htmlFor="plate-search" className="sr-only">Buscar por código ou unidade</label>
          <input id="plate-search" name="q" type="search" defaultValue={params.q} maxLength={64} autoComplete="off" spellCheck={false}
            placeholder="Buscar por código ou unidade" className={cx(fieldClass, "min-h-11 flex-1")} />
          <button type="submit" className={cx(focusRing, "inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-ink text-paper hover:bg-graphite-900")}>
            <Icon name="arrowRight" className="size-4" /><span className="sr-only">Buscar</span>
          </button>
        </form>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-aux text-graphite-600">
        <p role="status">{data.total === 0 ? "Nenhuma placa encontrada" : `Mostrando ${first}–${last} de ${data.total} ${data.total === 1 ? "placa" : "placas"}`}{params.q && <> para “<span className="font-semibold text-ink">{params.q}</span>”</>}</p>
        {filtered && <Link href="/app/nfc" prefetch={false} className={cx(focusRing, "inline-flex min-h-11 items-center rounded-md font-semibold text-ink underline-offset-4 hover:underline")}>Limpar filtros</Link>}
      </div>

      {data.total === 0 ? (
        <div className="mt-3 rounded-card border border-dashed border-graphite-300 px-6 py-10 text-center">
          <p className="font-display text-[1.1875rem] font-semibold">Nenhuma placa com estes filtros</p>
          <p className="mt-2 text-aux text-graphite-600">Confira a busca ou remova um filtro para ver mais placas.</p>
        </div>
      ) : (
        <div className="mt-3 overflow-hidden rounded-card border border-graphite-200 bg-white">
          <table className="w-full border-collapse text-left text-aux lg:table-fixed">
            <caption className="sr-only">Placas NFC da empresa, página {data.page} de {data.pages}</caption>
            <thead className="max-lg:sr-only">
              <tr className="border-b border-graphite-100 bg-graphite-50 text-xs font-semibold text-graphite-600">
                <th scope="col" className="w-[15.5rem] px-6 py-3 font-semibold">Código</th>
                <th scope="col" className="w-32 px-3 py-3 font-semibold">Estado da placa</th>
                <th scope="col" className="w-[24%] px-3 py-3 font-semibold">Unidade</th>
                <th scope="col" className="px-3 py-3 font-semibold">Destino publicado</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map(plate => <PlateTableRow key={plate.id} plate={plate} data={data} />)}
            </tbody>
          </table>
          <div className="flex flex-col gap-3 border-t border-graphite-100 px-4 py-3 text-aux text-graphite-600 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <p>A equipe ADSCOM cadastra e ativa as placas.</p>
            {data.pages > 1 && <Pagination params={params} page={data.page} pages={data.pages} />}
          </div>
        </div>
      )}
    </>
  );
}

function PlateTableRow({ plate, data }: { plate: PlateRow; data: PlatePage }) {
  const configuration = plate.current_configuration_id ? data.configurations?.get(plate.current_configuration_id) : undefined;
  const location = plate.location_id === null ? "Sem unidade" : data.locations.get(plate.location_id) ?? "Unidade indisponível";
  let destination: ReactNode;
  if (plate.current_configuration_id === null) {
    destination = plate.status === "ACTIVE"
      ? <span className="inline-flex items-center gap-1.5 font-medium text-warning-700"><Icon name="alert" className="size-4" />Sem destino publicado</span>
      : <span className="text-graphite-600">Sem destino publicado</span>;
  } else if (!configuration) {
    destination = <span className="text-graphite-600">Destino indisponível no momento</span>;
  } else if (configuration.mode === "MENU") {
    destination = <span className="break-words">{describeConfiguration(configuration)}</span>;
  } else {
    destination = <span className="flex min-w-0 items-center gap-2"><span className="shrink-0 rounded-md bg-graphite-100 px-1.5 py-0.5 text-xs font-semibold text-graphite-700">Link direto</span><span className="truncate font-code text-[0.8125rem]" title={configuration.destinationUrl}>{configuration.destinationUrl}</span></span>;
  }
  return (
    <tr className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 border-b border-graphite-100 px-4 py-3 last:border-b-0 lg:table-row lg:p-0">
      <td className="min-w-0 lg:px-6 lg:py-2">
        <Link href={`/app/nfc/${plate.id}`} prefetch={false} data-testid="plate-code"
          className={cx(focusRing, "group inline-flex min-h-11 max-w-full items-center gap-2 rounded-md font-code text-[0.8125rem] font-medium break-all text-ink")}>
          <span className="underline-offset-4 group-hover:underline">{plate.public_code}</span>
          <Icon name="arrowRight" className="size-4 shrink-0 text-graphite-600 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-cobalt-500" />
          <span className="sr-only">Abrir a placa</span>
        </Link>
      </td>
      <td className="self-center justify-self-end lg:px-3 lg:py-2">
        <Badge tone={plateStatusTone(plate.status)}><span className="sr-only">Estado: </span>{plateStatusLabel(plate.status)}</Badge>
      </td>
      {/* Celular: unidade e destino ocupam as duas colunas (uma URL longa não pode espremer o código). */}
      <td className="col-span-2 min-w-0 break-words text-graphite-700 lg:px-3 lg:py-2"><span className="sr-only lg:hidden">Unidade: </span>{location}</td>
      <td className="col-span-2 min-w-0 lg:px-3 lg:py-2" data-testid="plate-destination">
        <span className="sr-only lg:hidden">Destino: </span>{destination}
      </td>
    </tr>
  );
}

function Pagination({ params, page, pages }: { params: PlateListParams; page: number; pages: number }) {
  const numbers = [...new Set([1, page - 1, page, page + 1, pages])].filter(n => n >= 1 && n <= pages).sort((a, b) => a - b);
  const cell = cx(focusRing, "inline-flex size-11 items-center justify-center rounded-field text-aux font-semibold");
  return (
    <nav aria-label="Paginação" className="flex items-center gap-1 self-end">
      {page > 1
        ? <Link href={plateListHref({ pagina: page - 1 }, params)} prefetch={false} className={cx(cell, "text-ink hover:bg-graphite-100")}><Icon name="arrowLeft" className="size-4" /><span className="sr-only">Página anterior</span></Link>
        : <span aria-hidden="true" className={cx(cell, "text-graphite-300")}><Icon name="arrowLeft" className="size-4" /></span>}
      {numbers.map((number, index) => (
        <span key={number} className="flex items-center">
          {index > 0 && number - numbers[index - 1] > 1 && <span aria-hidden="true" className="px-1 text-graphite-600">…</span>}
          <Link href={plateListHref({ pagina: number }, params)} prefetch={false} aria-current={number === page ? "page" : undefined}
            className={cx(cell, number === page ? "bg-ink text-paper" : "text-graphite-700 hover:bg-graphite-100")}>
            <span className="sr-only">Página </span>{number}
          </Link>
        </span>
      ))}
      {page < pages
        ? <Link href={plateListHref({ pagina: page + 1 }, params)} prefetch={false} className={cx(cell, "text-ink hover:bg-graphite-100")}><Icon name="arrowRight" className="size-4" /><span className="sr-only">Próxima página</span></Link>
        : <span aria-hidden="true" className={cx(cell, "text-graphite-300")}><Icon name="arrowRight" className="size-4" /></span>}
    </nav>
  );
}

function ListSkeleton() {
  return (
    <div aria-busy="true" className="mt-6">
      <p className="sr-only">Carregando as placas…</p>
      <div aria-hidden="true" className="flex gap-2">{[0, 1, 2, 3].map(index => <span key={index} className="h-11 w-28 rounded-full bg-graphite-200 motion-safe:animate-pulse" />)}</div>
      <div aria-hidden="true" className="mt-5 h-72 rounded-card border border-graphite-200 bg-white motion-safe:animate-pulse" />
    </div>
  );
}
