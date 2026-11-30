import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { cx, focusRing } from "@/components/ui/cx";
import { PageHeader } from "@/components/ui/layout";
import { SimulatedTag } from "@/components/ui/simulated";
import { noticeClass } from "@/components/ui/status";
import { loadOverview } from "@/lib/dashboard/load-overview";
import { summarizeUnits } from "@/lib/dashboard/settings";
import { buildDemoNfcMetrics, DEMO_METRICS_BUSINESS, isMetricsPeriod, metricsPeriods, type MetricsPeriod } from "@/lib/nfc/demo-metrics";
import { getOrganizationContext } from "@/lib/organizations/context";
import { createClient } from "@/lib/supabase/server";
import { NfcTabs } from "../tabs";
import { DailyBars } from "./daily-bars";

// Métricas do NFC (Ecossistema, Etapa 3, 27/11/2026). Duas camadas, visualmente separadas:
// 1) AGORA: contagens reais da empresa atual (as mesmas leituras da Visão geral, sob RLS);
// 2) ACESSOS E CLIQUES: demonstração com um café fictício, porque a coleta de eventos (P8) não existe.
// Regras do P8: eventos não são pessoas; clique em "Avaliar no Google" não é avaliação publicada.

const periodLabel: Record<MetricsPeriod, string> = { 7: "7 dias", 30: "30 dias", 90: "90 dias" };
const change = (current: number, previous: number) => previous > 0 ? (current - previous) / previous : null;

export default async function NfcMetricsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // A página também valida sessão/contexto; o layout não é a barreira de autorização.
  const { loadFailed, currentOrganization, organizations } = await getOrganizationContext();
  const raw = (await searchParams).periodo;
  const period = (isMetricsPeriod(raw) ? Number(raw) : 30) as MetricsPeriod;
  return (
    <section aria-labelledby="page-title">
      <PageHeader title="NFC" description="Placas NFC e Menus Digitais da empresa." />
      <div className="-mt-10"><NfcTabs active="metrics" /></div>

      {!loadFailed && currentOrganization ? (
        <Suspense fallback={<div className="mt-10 h-40 animate-pulse rounded-card bg-graphite-100" />}>
          <RealNow organizationId={currentOrganization.id} />
        </Suspense>
      ) : !loadFailed && organizations.length > 1 ? (
        <p className={noticeClass("info", "mt-10")}>Selecione uma empresa no cabeçalho para ver a situação das placas.</p>
      ) : null}

      <Simulated period={period} />
    </section>
  );
}

function Stat({ label, value, live = false }: { label: string; value: number | null; live?: boolean }) {
  return (
    <div className="rounded-card border border-graphite-200 bg-white px-4 py-4">
      <dt className="flex items-center gap-2 font-body text-xs font-semibold text-graphite-600">
        {live && value !== null && value > 0 && <span aria-hidden="true" className="size-2 rounded-full bg-lime ring-2 ring-ink" />}{label}
      </dt>
      <dd className="mt-2 font-display text-[1.75rem] leading-none font-bold tracking-[-0.035em] text-ink tabular-nums">{value === null ? "—" : value.toLocaleString("pt-BR")}</dd>
    </div>
  );
}

async function RealNow({ organizationId }: { organizationId: string }) {
  const supabase = await createClient();
  const [overview, locations, plates] = await Promise.all([
    loadOverview(organizationId),
    supabase.from("locations").select("id, name, created_at").eq("organization_id", organizationId),
    supabase.from("nfc_plates").select("location_id, status").eq("organization_id", organizationId),
  ]);
  const units = !locations.error && !plates.error ? summarizeUnits(locations.data, plates.data) : null;
  const { plates: p, menus: m, destinations: d } = overview;
  return (
    <section aria-labelledby="agora-titulo" className="mt-10">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="agora-titulo" className="font-display text-h3 font-semibold text-ink">Agora</h2>
        <p className="font-body text-xs text-graphite-600">Dados reais da empresa atual</p>
      </div>
      {(!p || !m) && <p role="status" className={noticeClass("warning", "mt-4")}>Parte da situação não pôde ser carregada. Recarregue a página para tentar de novo.</p>}
      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Placas ativas" value={p?.active ?? null} live />
        <Stat label="Preparadas" value={p?.prepared ?? null} />
        <Stat label="Inativas" value={p?.inactive ?? null} />
        <Stat label="Sem destino" value={d?.none ?? null} />
        <Stat label="Menus publicados" value={m?.published ?? null} />
        <Stat label="Alterações a publicar" value={m ? m.pendingChanges + m.neverPublished : null} />
      </dl>
      {units && units.units.length > 0 && (
        <div className="mt-5 rounded-card border border-graphite-200 bg-white px-4 sm:px-5">
          <h3 className="sr-only">Placas por unidade</h3>
          <ul className="divide-y divide-graphite-100">
            {units.units.map(unit => (
              <li key={unit.id} className="flex items-center justify-between gap-4 py-3 font-body text-aux">
                <span className="min-w-0 truncate font-semibold text-ink">{unit.name}</span>
                <span className="shrink-0 text-graphite-600 tabular-nums">{unit.plates === 0 ? "Nenhuma placa" : `${unit.plates} ${unit.plates === 1 ? "placa" : "placas"}, ${unit.active} ${unit.active === 1 ? "ativa" : "ativas"}`}</span>
              </li>
            ))}
            {units.unassigned > 0 && <li className="flex justify-between py-3 font-body text-aux text-graphite-600"><span>Sem unidade</span><span className="tabular-nums">{units.unassigned}</span></li>}
          </ul>
        </div>
      )}
    </section>
  );
}

function HBars({ title, rows, unit, note }: { title: string; rows: { label: string; value: number; hint?: string }[]; unit: [string, string]; note?: ReactNode }) {
  const max = Math.max(1, ...rows.map(row => row.value));
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  return (
    <div className="rounded-card border border-graphite-200 bg-white p-5">
      <h3 className="font-body text-aux font-semibold text-graphite-700">{title}</h3>
      <ul className="mt-4 space-y-3">
        {rows.map(row => (
          <li key={row.label}>
            <div className="flex items-baseline justify-between gap-3 font-body text-aux">
              <span className="min-w-0 truncate font-semibold text-ink">{row.label}{row.hint && <span className="ml-1.5 font-normal text-graphite-500">{row.hint}</span>}</span>
              <span className="shrink-0 text-graphite-600 tabular-nums"><span className="font-semibold text-ink">{row.value.toLocaleString("pt-BR")}</span> {row.value === 1 ? unit[0] : unit[1]} ({Math.round((row.value / Math.max(1, total)) * 100)}%)</span>
            </div>
            <div aria-hidden="true" className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-graphite-100">
              <span className="block h-full origin-left rounded-full bg-ink motion-safe:animate-grow-x" style={{ width: `${(row.value / max) * 100}%` }} />
            </div>
          </li>
        ))}
      </ul>
      {note && <p className="mt-4 border-t border-graphite-100 pt-3 font-body text-xs leading-relaxed text-graphite-600">{note}</p>}
    </div>
  );
}

function Simulated({ period }: { period: MetricsPeriod }) {
  const data = buildDemoNfcMetrics(period);
  const series = (key: "accesses" | "opens" | "clicks") => data.days.map(day => ({ date: day.date, value: day[key] }));
  return (
    <section aria-labelledby="eventos-titulo" className="mt-14">
      <div className="flex flex-col gap-4 border-t border-graphite-200 pt-8 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="eventos-titulo" className="font-display text-h3 font-semibold text-ink">Acessos e cliques</h2>
            <SimulatedTag />
          </div>
          <p className="mt-2 max-w-2xl font-body text-aux leading-relaxed text-graphite-700">
            A contagem de acessos e cliques ainda não está ativa. Para mostrar como esta área vai funcionar, os números abaixo são de um estabelecimento fictício, o {DEMO_METRICS_BUSINESS}.
          </p>
        </div>
        <nav aria-label="Período da demonstração" className="shrink-0">
          <ul className="inline-flex gap-1 rounded-full border border-graphite-200 bg-white p-1">
            {metricsPeriods.map(option => (
              <li key={option}>
                <Link href={`/app/nfc/metricas?periodo=${option}`} prefetch={false} scroll={false} aria-current={option === period ? "true" : undefined}
                  className={cx(focusRing, "inline-flex min-h-10 items-center rounded-full px-3.5 font-body text-aux font-semibold transition-[color,background-color,transform] duration-150 active:scale-[0.97]",
                    option === period ? "bg-ink text-paper" : "text-graphite-600 hover:bg-graphite-100 hover:text-ink")}>{periodLabel[option]}</Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>

      <div key={period} className="mt-6 grid gap-3 md:grid-cols-3 [&>*]:min-w-0">
        <DailyBars title="Acessos às placas" unit={["acesso", "acessos"]} total={data.totals.accesses} delta={change(data.totals.accesses, data.previous.accesses)} days={series("accesses")} />
        <DailyBars title="Aberturas do menu" unit={["abertura", "aberturas"]} total={data.totals.opens} delta={change(data.totals.opens, data.previous.opens)} days={series("opens")} />
        <DailyBars title="Cliques em botões" unit={["clique", "cliques"]} total={data.totals.clicks} delta={change(data.totals.clicks, data.previous.clicks)} days={series("clicks")} />
      </div>
      <p className="mt-3 font-body text-xs text-graphite-600">Variação em relação aos {periodLabel[period]} anteriores.</p>

      <div className="mt-6 grid gap-3 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] [&>*]:min-w-0">
        <HBars title="Botões mais usados" unit={["clique", "cliques"]} rows={data.buttons.map(button => ({ label: button.label, value: button.clicks, hint: button.kind }))}
          note="Um clique em Avaliar no Google mostra que a pessoa abriu a página de avaliação, não que publicou uma avaliação." />
        <HBars title="Acessos por placa" unit={["acesso", "acessos"]} rows={data.plates.map(plate => ({ label: plate.label, value: plate.accesses }))}
          note="Cada placa tem o próprio endereço, então dá para comparar onde ela está posicionada." />
      </div>

      <section aria-labelledby="glossario-titulo" className="mt-10 max-w-3xl">
        <h3 id="glossario-titulo" className="font-display text-body font-semibold text-ink">O que cada número mede</h3>
        <dl className="mt-3 divide-y divide-graphite-200 border-y border-graphite-200 font-body text-aux">
          {[
            ["Acesso à placa", "O endereço da placa foi aberto, por aproximação NFC ou pelo QR Code.", "Não é uma pessoa única: a mesma pessoa pode abrir várias vezes."],
            ["Abertura do menu", "A página do Menu Digital foi exibida.", "Não garante que a pessoa leu o menu."],
            ["Clique em botão", "Um botão publicado foi tocado.", "Não confirma contato, venda ou conclusão no destino."],
          ].map(([term, does, doesnt]) => (
            <div key={term} className="grid gap-1 py-3 sm:grid-cols-[11rem_1fr] sm:gap-6">
              <dt className="font-semibold text-ink">{term}</dt>
              <dd className="text-graphite-700">{does} <span className="text-graphite-600">{doesnt}</span></dd>
            </div>
          ))}
        </dl>
      </section>
    </section>
  );
}
