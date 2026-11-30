import Link from "next/link";
import type { ReactNode } from "react";
import { Delta, InlineBar, StarRating } from "@/components/ui/charts";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon, type IconName } from "@/components/ui/icons";
import { DataTag } from "@/components/ui/simulation";
import type { DemoDataset } from "@/lib/reviews/demo-data";
import { formatInt, formatKm, formatRating, formatSignedPercent, plural, round1 } from "@/lib/reviews/format";
import {
  averageRating, averageUntil, buildRecommendations, compare, competitorsWithin, ownCompetitorEntry, pendingReplies, periodLabels,
  periodRange, plateSummary, reviewsBetween, sumPerformance, unitName, type PeriodKey,
} from "@/lib/reviews/insights";
import { GoalsSection } from "./growth";
import { ReputationEvolution } from "./reputation-evolution";
import { PeriodControl, RecommendationList, SectionHeading, SourceNote } from "./parts";
import { buildEvolution } from "./reputation";

const linkClass = cx(focusRing, "mt-4 inline-flex min-h-11 items-center gap-1.5 rounded-md font-body text-aux font-semibold text-cobalt-500 hover:text-cobalt-700");

function Fact({ icon, label, value, href, children }: { icon: IconName; label: string; value: string; href: string; children?: ReactNode }) {
  return (
    <div className="min-w-0 border-t border-graphite-700 pt-4">
      <dt>
        <Link href={href} prefetch={false} className={cx(focusRing, "group inline-flex items-center gap-2 rounded-md font-body text-xs font-medium text-graphite-300 hover:text-paper focus-visible:outline-paper")}>
          <Icon name={icon} className="size-4" />{label}<Icon name="arrowRight" className="size-3.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100" />
        </Link>
      </dt>
      <dd className="mt-2 font-display text-[1.75rem] leading-none font-semibold tracking-[-0.02em] text-paper tabular-nums">{value}</dd>
      {children && <dd className="mt-2 font-body text-xs text-graphite-300">{children}</dd>}
    </div>
  );
}

// Resumo executivo em frases: o que mudou no período e o que pede atenção.
function ExecutiveSummary({ data, period }: { data: DemoDataset; period: PeriodKey }) {
  const range = periodRange(data.referenceDate, period);
  const label = periodLabels[period];
  const rating = averageRating(data.reviews) ?? 0;
  const before = averageUntil(data.reviews, range.previous.end) ?? rating;
  const ratingDelta = round1(rating) - round1(before);
  const volume = compare(reviewsBetween(data.reviews, range.current).length, reviewsBetween(data.reviews, range.previous).length);
  const pending = pendingReplies(data.reviews, data.referenceDate);
  const views = compare(sumPerformance(data.performance, range.current).views, sumPerformance(data.performance, range.previous).views);
  const ratingText = ratingDelta > 0 ? `Sua nota no Google subiu para ${formatRating(rating)}`
    : ratingDelta < 0 ? `Sua nota no Google caiu para ${formatRating(rating)}` : `Sua nota no Google segue em ${formatRating(rating)}`;
  const diff = volume.delta;
  const volumeText = diff === 0 ? "o mesmo número do período anterior" : `${formatInt(Math.abs(diff))} ${diff > 0 ? "a mais" : "a menos"} que nos ${label} anteriores`;
  return (
    <section aria-labelledby="resumo-titulo" className="rounded-panel bg-ink px-6 py-8 text-paper sm:px-10 sm:py-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 id="resumo-titulo" className="font-body text-aux font-semibold text-graphite-300">Resumo dos últimos {label}</h2>
        <DataTag kind="simulated" inverse />
      </div>
      <p className="mt-5 max-w-[30ch] font-display text-[1.75rem] leading-[1.12] font-bold tracking-[-0.03em] text-balance sm:text-[2.25rem]">
        {ratingText}, com {plural(volume.current, "avaliação nova", "avaliações novas")} nos últimos {label}.
      </p>
      <p className="mt-3 font-body text-body text-graphite-300">São {volumeText}.{pending.total > 0 && ` ${plural(pending.total, "avaliação ainda espera", "avaliações ainda esperam")} resposta.`}</p>
      <dl className="mt-10 grid grid-cols-2 gap-x-6 gap-y-8 lg:grid-cols-4">
        <Fact icon="star" label="Nota no Google" value={formatRating(rating)} href="/app/avaliacoes">
          <span className="flex flex-wrap items-center gap-2"><StarRating value={round1(rating)} tone="lime" className="text-sm" />{plural(data.reviews.length, "avaliação", "avaliações")}</span>
        </Fact>
        <Fact icon="plus" label={`Novas em ${label}`} value={formatInt(volume.current)} href="/app/avaliacoes">
          {volume.deltaPct === null ? "sem base anterior" : `${formatSignedPercent(volume.deltaPct)} sobre o período anterior (${formatInt(volume.previous)})`}
        </Fact>
        <Fact icon="message" label="Sem resposta" value={formatInt(pending.total)} href="/app/avaliacoes?resposta=pendente">
          {pending.negative > 0 ? `${plural(pending.negative, "negativa", "negativas")}, ${formatInt(pending.over48h)} há mais de 48 h` : `${formatInt(pending.over48h)} há mais de 48 h`}
        </Fact>
        <Fact icon="search" label="Visualizações do perfil" value={formatInt(views.current)} href="/app/presenca">
          {views.deltaPct === null ? "sem base anterior" : `${formatSignedPercent(views.deltaPct)} sobre o período anterior`}
        </Fact>
      </dl>
    </section>
  );
}

// Resumo competitivo: uma frase e a comparação com o vizinho mais avaliado (detalhe em Presença).
function CompetitiveSnapshot({ data }: { data: DemoDataset }) {
  const own = ownCompetitorEntry(data);
  const near = competitorsWithin(data.competitors, 1, data.category);
  const better = near.filter(item => item.rating > own.rating).length;
  const bigger = near.filter(item => item.reviewCount > own.reviewCount).length;
  const leader = [...near].sort((a, b) => b.reviewCount - a.reviewCount)[0];
  const max = Math.max(own.reviewCount, leader?.reviewCount ?? 0, 1);
  return (
    <section aria-labelledby="competitivo-titulo">
      <SectionHeading id="competitivo-titulo" title="Resumo competitivo" tags={["simulated", "contract"]} />
      <p className="font-body text-aux text-graphite-700">
        Até {formatKm(1)} da {unitName(data.units, data.competitorOrigin)} há {plural(near.length, "cafeteria", "cafeterias")}.{" "}
        {better === 0 ? "Nenhuma tem nota maior que a sua" : `${formatInt(better)} ${better === 1 ? "tem" : "têm"} nota maior`}; {bigger === 0 ? "nenhuma tem mais avaliações." : `${formatInt(bigger)} ${bigger === 1 ? "tem" : "têm"} mais avaliações.`}
      </p>
      {leader && (
        <dl className="mt-5 grid gap-4">
          {[{ name: "Você", rating: own.rating, count: own.reviewCount, highlight: true }, { name: leader.name, rating: leader.rating, count: leader.reviewCount, highlight: false }].map(row => (
            <div key={row.name}>
              <div className="flex items-baseline justify-between gap-3 font-body text-aux">
                <dt className={cx("font-semibold", row.highlight ? "text-ink" : "text-graphite-700")}>{row.name}</dt>
                <dd className="tabular-nums text-graphite-700"><span className="font-semibold text-ink">{formatInt(row.count)}</span> avaliações, nota {formatRating(row.rating)}</dd>
              </div>
              <dd className="mt-1.5"><InlineBar ratio={row.count / max} highlight={row.highlight} /></dd>
            </div>
          ))}
        </dl>
      )}
      <Link href="/app/presenca#concorrentes" prefetch={false} className={linkClass}>Ver mapa e concorrentes<Icon name="arrowRight" className="size-4" /></Link>
    </section>
  );
}

// Resultados NFC: aberturas e cliques das placas ao lado das avaliações novas (medidas diferentes, nunca somadas).
function NfcResults({ data, period }: { data: DemoDataset; period: PeriodKey }) {
  const range = periodRange(data.referenceDate, period);
  const sum = (key: "menuOpens" | "reviewClicks", which: "current" | "previous") => plateSummary(data, range[which]).reduce((total, row) => total + row[key], 0);
  const metrics = [
    { label: "Aberturas do menu pelas placas", now: sum("menuOpens", "current"), before: sum("menuOpens", "previous") },
    { label: "Cliques em Avaliar no Google", now: sum("reviewClicks", "current"), before: sum("reviewClicks", "previous") },
    { label: "Avaliações novas no Google", now: reviewsBetween(data.reviews, range.current).length, before: reviewsBetween(data.reviews, range.previous).length },
  ];
  return (
    <section aria-labelledby="nfc-resultados-titulo">
      <SectionHeading id="nfc-resultados-titulo" title="Resultados NFC" tags={["simulated"]} />
      <dl className="grid grid-cols-3 divide-x divide-graphite-200 rounded-card border border-graphite-200 bg-white">
        {metrics.map(item => {
          const delta = compare(item.now, item.before);
          return (
            <div key={item.label} className="min-w-0 p-4">
              <dt className="font-body text-xs font-semibold text-graphite-600">{item.label}</dt>
              <dd className="mt-2 font-display text-h3 leading-none font-semibold text-ink tabular-nums">{formatInt(item.now)}</dd>
              <dd className="mt-1.5"><Delta value={delta.delta} label={formatSignedPercent(delta.deltaPct)} /></dd>
            </div>
          );
        })}
      </dl>
      <SourceNote>O clique só abre a página de avaliação: não dá para saber quantos viraram avaliação publicada, por isso os números ficam lado a lado e não se somam.</SourceNote>
      <Link href="/app/relatorios#placas" prefetch={false} className={linkClass}>Ver desempenho por placa<Icon name="arrowRight" className="size-4" /></Link>
    </section>
  );
}

// Visão geral: o centro de inteligência (cada bloco resume e leva à página dona do dado).
export function OverviewIntelligence({ data, period }: { data: DemoDataset; period: PeriodKey }) {
  const recommendations = buildRecommendations(data);
  const [top, rest] = [recommendations.slice(0, 3), recommendations.slice(3)];
  return (
    <div className="grid gap-16 [&>*]:min-w-0">
      <ExecutiveSummary data={data} period={period} />

      <section aria-labelledby="agora-titulo">
        <SectionHeading id="agora-titulo" title="O que fazer agora" tags={["simulated"]}
          description="Prioridades calculadas a partir das avaliações, das buscas e das placas. Cada uma cita o número que a motivou."
          aside={<PeriodControl path="/app" period={period} />} />
        <RecommendationList items={top} />
        {rest.length > 0 && (
          <details className="group mt-2">
            <summary className={cx(focusRing, "inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-md font-body text-aux font-semibold text-cobalt-500 hover:text-cobalt-700 [&::-webkit-details-marker]:hidden")}>
              <span className="group-open:hidden">Ver mais {plural(rest.length, "recomendação", "recomendações")}</span>
              <span className="hidden group-open:inline">Mostrar menos</span>
              <Icon name="chevronDown" className="size-4 transition-transform duration-150 group-open:rotate-180" />
            </summary>
            <RecommendationList items={rest} />
          </details>
        )}
      </section>

      <section aria-labelledby="evolucao-resumo-titulo">
        <SectionHeading id="evolucao-resumo-titulo" title="Evolução da reputação" tags={["simulated", "contract"]}
          description="Como a nota e o volume de avaliações mudaram, comparados ao período anterior e às ativações das placas NFC. Mudanças próximas de uma ativação coincidem no tempo, mas isso não prova que a placa as causou." />
        <ReputationEvolution {...buildEvolution(data)} />
        <SourceNote>Simulação. Com o Perfil da Empresa conectado, a nota exibida e as avaliações viriam da API do Google (sujeita a contrato). As datas das placas poderão vir das ativações já registradas no NFC; a instalação física não é registrada.</SourceNote>
      </section>

      <div className="grid gap-14 lg:grid-cols-2 lg:gap-12 [&>*]:min-w-0">
        <CompetitiveSnapshot data={data} />
        <NfcResults data={data} period={period} />
      </div>

      <GoalsSection data={data} />
    </div>
  );
}
