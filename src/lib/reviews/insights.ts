// Métricas da Central de Inteligência Local: funções puras sobre o conjunto (simulado nesta etapa).
// Todo indicador exibido sai daqui, para que números, gráficos, metas e comparações sejam coerentes.
import { addDays, daysBetween } from "./demo-data.ts";
import type {
  CompetitorCategory, DailyPerformance, DemoCompetitor, DemoDataset, DemoGoal, DemoPlate, DemoReview, DemoUnit, Stars, UnitId,
} from "./demo-data.ts";
import { formatDay, formatInt, formatKm, formatMonth, formatPercent, formatRating, formatSignedPercent, plural, round1 } from "./format.ts";

export type PeriodKey = "7d" | "30d" | "90d" | "12m";
export const periodDays: Record<PeriodKey, number> = { "7d": 7, "30d": 30, "90d": 90, "12m": 365 };
export const periodLabels: Record<PeriodKey, string> = { "7d": "7 dias", "30d": "30 dias", "90d": "90 dias", "12m": "12 meses" };
export const isPeriodKey = (value: unknown): value is PeriodKey => typeof value === "string" && value in periodDays;

export interface DateRange { start: string; end: string }
export interface PeriodRange { days: number; current: DateRange; previous: DateRange }

export function periodRange(referenceDate: string, key: PeriodKey): PeriodRange {
  const days = periodDays[key];
  const start = addDays(referenceDate, -(days - 1));
  const previousEnd = addDays(start, -1);
  return { days, current: { start, end: referenceDate }, previous: { start: addDays(previousEnd, -(days - 1)), end: previousEnd } };
}

export const inRange = (date: string, range: DateRange) => date >= range.start && date <= range.end;
export const reviewsBetween = (reviews: DemoReview[], range: DateRange) => reviews.filter(review => inRange(review.date, range));
export const ratingSum = (reviews: DemoReview[]) => reviews.reduce((sum, review) => sum + review.rating, 0);
export const averageRating = (reviews: DemoReview[]) => (reviews.length === 0 ? null : ratingSum(reviews) / reviews.length);
// Média acumulada até uma data (inclusive): é a nota que o perfil mostraria naquele dia.
export const averageUntil = (reviews: DemoReview[], date: string) => averageRating(reviews.filter(review => review.date <= date));

export interface DistributionRow { stars: Stars; count: number; share: number }
export function ratingDistribution(reviews: DemoReview[]): DistributionRow[] {
  return ([5, 4, 3, 2, 1] as Stars[]).map(stars => {
    const count = reviews.filter(review => review.rating === stars).length;
    return { stars, count, share: reviews.length === 0 ? 0 : count / reviews.length };
  });
}

export interface Comparison { current: number; previous: number; delta: number; deltaPct: number | null }
// Sem base anterior não existe variação percentual (evita "Infinity%").
export function compare(current: number, previous: number): Comparison {
  return { current, previous, delta: current - previous, deltaPct: previous === 0 ? null : (current - previous) / previous };
}

export const isPending = (review: DemoReview) => review.replyDate === null;
export interface PendingSummary { total: number; over48h: number; negative: number; oldestDays: number | null }
export function pendingReplies(reviews: DemoReview[], referenceDate: string): PendingSummary {
  const pending = reviews.filter(isPending);
  const ages = pending.map(review => daysBetween(review.date, referenceDate));
  return {
    total: pending.length,
    over48h: ages.filter(age => age >= 2).length,
    negative: pending.filter(review => review.rating <= 2).length,
    oldestDays: ages.length === 0 ? null : Math.max(...ages),
  };
}

export interface ReplyStats { total: number; replied: number; rate: number | null; within48h: number; medianDays: number | null }
export function replyStats(reviews: DemoReview[]): ReplyStats {
  const delays = reviews.filter(review => review.replyDate !== null)
    .map(review => daysBetween(review.date, review.replyDate as string)).sort((a, b) => a - b);
  const middle = Math.floor(delays.length / 2);
  return {
    total: reviews.length,
    replied: delays.length,
    rate: reviews.length === 0 ? null : delays.length / reviews.length,
    within48h: delays.filter(days => days <= 2).length,
    medianDays: delays.length === 0 ? null : delays.length % 2 ? delays[middle] : (delays[middle - 1] + delays[middle]) / 2,
  };
}

export type Granularity = "week" | "month";
export interface ReviewBucket { key: string; label: string; start: string; end: string; count: number; average: number | null; cumulativeAverage: number | null }

export function bucketRanges(referenceDate: string, granularity: Granularity, count: number): (DateRange & { label: string })[] {
  const ranges: (DateRange & { label: string })[] = [];
  if (granularity === "week") {
    for (let index = count - 1; index >= 0; index--) {
      const end = addDays(referenceDate, -7 * index);
      const start = addDays(end, -6);
      ranges.push({ start, end, label: formatDay(start) });
    }
  } else {
    const [year, month] = referenceDate.split("-").map(Number);
    for (let index = count - 1; index >= 0; index--) {
      const date = new Date(Date.UTC(year, month - 1 - index, 1));
      const start = date.toISOString().slice(0, 10);
      const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
      ranges.push({ start, end: last > referenceDate ? referenceDate : last, label: formatMonth(start) });
    }
  }
  return ranges;
}

export function reviewBuckets(reviews: DemoReview[], referenceDate: string, granularity: Granularity, count: number): ReviewBucket[] {
  return bucketRanges(referenceDate, granularity, count).map(range => {
    const inside = reviewsBetween(reviews, range);
    return { key: range.start, label: range.label, start: range.start, end: range.end, count: inside.length,
      average: averageRating(inside), cumulativeAverage: averageUntil(reviews, range.end) };
  });
}

export type ReplyFilter = "all" | "pending" | "replied";
// stars vazio = todas as notas; os filtros rápidos podem combinar estrelas (ex.: 1 e 2).
export type ReviewSort = "recent" | "lowest" | "pending";
export interface ReviewFilter { period: PeriodKey | "all"; stars: Stars[]; reply: ReplyFilter; unit: UnitId | "all"; sort?: ReviewSort; search?: string }
export const defaultReviewFilter: ReviewFilter = { period: "all", stars: [], reply: "all", unit: "all", sort: "recent", search: "" };
export const sortParam: Record<ReviewSort, string> = { recent: "", lowest: "notas-baixas", pending: "sem-resposta-primeiro" };
export const SEARCH_MAX = 80;
// Busca sem acento nem caixa ("DEMOROU" encontra "demorou", "cafe" encontra "café").
export const normalizeSearch = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
// Parâmetros da URL (compartilháveis): ?periodo=30d&estrelas=1,2&resposta=pendente&unidade=centro
export const replyParam: Record<ReplyFilter, string> = { all: "", pending: "pendente", replied: "respondida" };
const isStars = (value: number): value is Stars => Number.isInteger(value) && value >= 1 && value <= 5;
export function parseReviewFilter(params: Record<string, string | undefined>): ReviewFilter {
  const stars = [...new Set((params.estrelas ?? "").split(",").map(Number).filter(isStars))].sort((x, y) => y - x);
  const reply = (Object.entries(replyParam) as [ReplyFilter, string][]).find(([, param]) => param !== "" && param === params.resposta)?.[0];
  return {
    period: isPeriodKey(params.periodo) ? params.periodo : "all",
    stars: stars.length === 5 ? [] : stars,
    reply: reply ?? "all",
    unit: params.unidade === "centro" || params.unidade === "jardins" ? params.unidade : "all",
    sort: (Object.entries(sortParam) as [ReviewSort, string][]).find(([, param]) => param !== "" && param === params.ordem)?.[0] ?? "recent",
    search: (params.busca ?? "").trim().slice(0, SEARCH_MAX),
  };
}
export function reviewFilterQuery(filter: ReviewFilter): Record<string, string> {
  const query: Record<string, string> = {};
  if (filter.period !== "all") query.periodo = filter.period;
  if (filter.stars.length) query.estrelas = filter.stars.join(",");
  if (filter.reply !== "all") query.resposta = replyParam[filter.reply];
  if (filter.unit !== "all") query.unidade = filter.unit;
  if (filter.sort && filter.sort !== "recent") query.ordem = sortParam[filter.sort];
  if (filter.search?.trim()) query.busca = filter.search.trim().slice(0, SEARCH_MAX);
  return query;
}

export function filterReviews(reviews: DemoReview[], filter: ReviewFilter, referenceDate: string) {
  const range = filter.period === "all" ? null : periodRange(referenceDate, filter.period).current;
  const needle = normalizeSearch(filter.search ?? "");
  return reviews.filter(review => (range === null || inRange(review.date, range))
    && (needle === "" || normalizeSearch(`${review.text ?? ""} ${review.author}`).includes(needle))
    && (filter.stars.length === 0 || filter.stars.includes(review.rating))
    && (filter.reply === "all" || (filter.reply === "pending") === isPending(review))
    && (filter.unit === "all" || review.unitId === filter.unit));
}

export interface PerformanceTotals { searchViews: number; mapsViews: number; views: number; calls: number; directions: number; websiteClicks: number; actions: number }
export function sumPerformance(rows: DailyPerformance[], range: DateRange, unit: UnitId | "all" = "all"): PerformanceTotals {
  const totals = { searchViews: 0, mapsViews: 0, views: 0, calls: 0, directions: 0, websiteClicks: 0, actions: 0 };
  for (const row of rows) {
    if (!inRange(row.date, range) || (unit !== "all" && row.unitId !== unit)) continue;
    totals.searchViews += row.searchViews;
    totals.mapsViews += row.mapsViews;
    totals.calls += row.calls;
    totals.directions += row.directions;
    totals.websiteClicks += row.websiteClicks;
  }
  totals.views = totals.searchViews + totals.mapsViews;
  totals.actions = totals.calls + totals.directions + totals.websiteClicks;
  return totals;
}

export interface PerformanceBucket { key: string; label: string; start: string; end: string; searchViews: number; mapsViews: number }
export function performanceBuckets(rows: DailyPerformance[], referenceDate: string, granularity: Granularity, count: number): PerformanceBucket[] {
  return bucketRanges(referenceDate, granularity, count).map(range => {
    const totals = sumPerformance(rows, range);
    return { key: range.start, label: range.label, start: range.start, end: range.end, searchViews: totals.searchViews, mapsViews: totals.mapsViews };
  });
}

export interface PlateSummary { plate: DemoPlate; unitName: string; menuOpens: number; reviewClicks: number; clickShare: number | null; daysActive: number }
export function plateSummary(data: DemoDataset, range: DateRange): PlateSummary[] {
  return data.plates.map(plate => {
    const rows = data.plateDaily.filter(row => row.plateId === plate.id && inRange(row.date, range));
    const menuOpens = rows.reduce((sum, row) => sum + row.menuOpens, 0);
    const reviewClicks = rows.reduce((sum, row) => sum + row.reviewClicks, 0);
    return { plate, unitName: unitName(data.units, plate.unitId), menuOpens, reviewClicks,
      clickShare: menuOpens === 0 ? null : reviewClicks / menuOpens, daysActive: rows.length };
  });
}

export const unitName = (units: DemoUnit[], id: UnitId) => units.find(unit => unit.id === id)?.name ?? id;

export interface UnitSummary {
  unit: DemoUnit; average: number | null; total: number; newInRange: number; previousInRange: number; pending: number;
  views: number; actions: number; reviewClicks: number;
}
export function unitSummary(data: DemoDataset, period: PeriodRange): UnitSummary[] {
  const plates = plateSummary(data, period.current);
  return data.units.map(unit => {
    const reviews = data.reviews.filter(review => review.unitId === unit.id);
    const performance = sumPerformance(data.performance, period.current, unit.id);
    return {
      unit, average: averageRating(reviews), total: reviews.length,
      newInRange: reviewsBetween(reviews, period.current).length,
      previousInRange: reviewsBetween(reviews, period.previous).length,
      pending: reviews.filter(isPending).length,
      views: performance.views, actions: performance.actions,
      reviewClicks: plates.filter(row => row.plate.unitId === unit.id).reduce((sum, row) => sum + row.reviewClicks, 0),
    };
  });
}

export interface KeywordRow { term: string; count: number | null; previous: number | null; deltaPct: number | null }
export function keywordRows(data: DemoDataset): KeywordRow[] {
  const terms = [...new Set(data.keywords.map(row => row.term))];
  const countOf = (term: string, month: string) => data.keywords.find(row => row.term === term && row.month === month)?.count ?? null;
  return terms.map(term => {
    const count = countOf(term, data.keywordMonths.current);
    const previous = countOf(term, data.keywordMonths.previous);
    return { term, count, previous, deltaPct: count !== null && previous ? (count - previous) / previous : null };
  }).sort((a, b) => (b.count ?? -1) - (a.count ?? -1));
}

export interface CompetitorEntry extends DemoCompetitor { own: boolean }
// A própria unidade entra na comparação com nota (1 casa, como o Google exibe) e volume calculados das avaliações.
export function ownCompetitorEntry(data: DemoDataset): CompetitorEntry {
  const reviews = data.reviews.filter(review => review.unitId === data.competitorOrigin);
  return {
    id: "own", name: data.businessName, category: data.category,
    distanceKm: 0, bearingDeg: 0, rating: round1(averageRating(reviews) ?? 0), reviewCount: reviews.length, own: true,
  };
}
export function competitorsWithin(competitors: DemoCompetitor[], radiusKm: number, category: CompetitorCategory | "all") {
  return competitors.filter(item => item.distanceKm <= radiusKm && (category === "all" || item.category === category));
}

export interface GoalProgress {
  goal: DemoGoal; current: number; ratio: number; met: boolean; daysLeft: number;
  fiveStarsNeeded?: number; remaining?: number; projected?: number; eligible?: number; within?: number;
}
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
export function goalProgress(goal: DemoGoal, data: DemoDataset): GoalProgress {
  const reference = data.referenceDate;
  const daysLeft = Math.max(0, daysBetween(reference, goal.end));
  const inGoal = reviewsBetween(data.reviews, { start: goal.start, end: reference });
  if (goal.kind === "rating") {
    const all = data.reviews.filter(review => review.date <= reference);
    const current = averageRating(all) ?? 0;
    const baseline = averageUntil(data.reviews, addDays(goal.start, -1)) ?? current;
    // Meta medida pela média exata (a exibição com 1 casa pode arredondar para cima antes de a meta ser atingida).
    const met = current >= goal.target - 1e-9;
    // Quantas avaliações 5★ seriam necessárias para a média chegar à meta: (soma + 5n) / (total + n) ≥ meta.
    const fiveStarsNeeded = met ? 0 : Math.ceil((goal.target * all.length - ratingSum(all)) / (5 - goal.target) - 1e-9);
    const span = goal.target - baseline;
    return { goal, current, met, daysLeft, fiveStarsNeeded, ratio: met ? 1 : span <= 0 ? 0 : clamp01((current - baseline) / span) };
  }
  if (goal.kind === "newReviews") {
    const current = inGoal.length;
    const elapsed = daysBetween(goal.start, reference) + 1;
    const total = daysBetween(goal.start, goal.end) + 1;
    return { goal, current, met: current >= goal.target, daysLeft, ratio: clamp01(current / goal.target),
      remaining: Math.max(0, goal.target - current), projected: Math.round((current / elapsed) * total) };
  }
  // Resposta em até 48 h: só contam avaliações que já tiveram 48 h para serem respondidas.
  const eligible = inGoal.filter(review => daysBetween(review.date, reference) >= 2);
  const within = eligible.filter(review => review.replyDate !== null && daysBetween(review.date, review.replyDate) <= 2).length;
  const current = eligible.length === 0 ? 1 : within / eligible.length;
  return { goal, current, met: current >= goal.target, daysLeft, ratio: clamp01(current / goal.target), eligible: eligible.length, within };
}

// href: onde se age (Avaliações, Presença, Relatórios ou as metas da Visão geral).
export interface Recommendation { id: string; priority: 1 | 2 | 3; title: string; detail: string; href: string; actionLabel: string }

// Recomendações calculadas a partir dos próprios números (cada uma cita o dado que a motivou).
export function buildRecommendations(data: DemoDataset): Recommendation[] {
  const reference = data.referenceDate;
  const list: Recommendation[] = [];
  const pending = data.reviews.filter(isPending);
  const negative = pending.filter(review => review.rating <= 2);
  if (negative.length > 0) {
    const oldest = Math.max(...negative.map(review => daysBetween(review.date, reference)));
    list.push({
      id: "negativas", priority: 1, href: "/app/avaliacoes?estrelas=2,1&resposta=pendente", actionLabel: "Responder agora",
      title: `${negative.length === 1 ? "Uma avaliação negativa está" : `${formatInt(negative.length)} avaliações negativas estão`} sem resposta`,
      detail: `A mais antiga espera há ${plural(oldest, "dia", "dias")}. Quem lê as avaliações antes de visitar vê primeiro como você reage às críticas.`,
    });
  }
  const others = pending.filter(review => review.rating > 2 && daysBetween(review.date, reference) >= 2);
  if (others.length > 0) {
    list.push({
      id: "pendentes", priority: 2, href: "/app/avaliacoes?resposta=pendente", actionLabel: "Ver pendentes",
      title: `${plural(others.length, "avaliação aguarda", "avaliações aguardam")} resposta há mais de 48 horas`,
      detail: "Agradecer quem elogiou leva um minuto e mostra que há alguém cuidando do perfil.",
    });
  }
  const ratingGoal = data.goals.find(goal => goal.kind === "rating");
  if (ratingGoal) {
    const progress = goalProgress(ratingGoal, data);
    if (!progress.met && progress.fiveStarsNeeded) {
      list.push({
        id: "meta-nota", priority: 2, href: "/app#metas", actionLabel: "Ver metas",
        title: `Faltam ${plural(progress.fiveStarsNeeded, "avaliação 5 estrelas", "avaliações 5 estrelas")} para a nota chegar a ${formatRating(ratingGoal.target)}`,
        detail: `A média atual é ${formatRating(progress.current)} com ${formatInt(data.reviews.length)} avaliações. O prazo termina em ${plural(progress.daysLeft, "dia", "dias")}.`,
      });
    }
  }
  const origin = ownCompetitorEntry(data);
  const rival = data.competitors
    .filter(item => item.category === data.category && item.distanceKm <= 1 && item.reviewCount > origin.reviewCount)
    .sort((a, b) => a.distanceKm - b.distanceKm)[0];
  if (rival) {
    list.push({
      id: "concorrente", priority: 2, href: "/app/presenca#concorrentes", actionLabel: "Comparar",
      title: `${rival.name}, a ${formatKm(rival.distanceKm)}, tem ${formatInt(rival.reviewCount - origin.reviewCount)} avaliações a mais`,
      detail: `São ${formatInt(rival.reviewCount)} avaliações e nota ${formatRating(rival.rating)}, contra ${formatInt(origin.reviewCount)} e ${formatRating(origin.rating)} da ${unitName(data.units, data.competitorOrigin)}. Volume pesa na escolha de quem compara opções no mapa.`,
    });
  }
  const unitAverages = data.units.map(unit => ({ unit, average: averageRating(data.reviews.filter(review => review.unitId === unit.id)) ?? 0 }))
    .sort((a, b) => a.average - b.average);
  const [lowest, highest] = [unitAverages[0], unitAverages[unitAverages.length - 1]];
  if (unitAverages.length > 1 && round1(highest.average) - round1(lowest.average) >= 0.1) {
    const critical = data.reviews.filter(review => review.unitId === lowest.unit.id && review.rating <= 3);
    const waiting = critical.filter(review => review.text !== null && /esper|demor/i.test(review.text)).length;
    list.push({
      id: "unidade", priority: 2, href: "/app/relatorios#unidades", actionLabel: "Comparar unidades",
      title: `${lowest.unit.name} está ${formatRating(round1(highest.average) - round1(lowest.average))} abaixo da ${highest.unit.name}`,
      detail: waiting > 0
        ? `${formatInt(waiting)} das ${formatInt(critical.length)} avaliações de 1 a 3 estrelas da unidade citam espera ou demora.`
        : `A unidade tem ${plural(critical.length, "avaliação", "avaliações")} de 1 a 3 estrelas.`,
    });
  }
  const growing = keywordRows(data).filter(row => row.deltaPct !== null && row.count !== null && row.count >= 50)
    .sort((a, b) => (b.deltaPct ?? 0) - (a.deltaPct ?? 0))[0];
  if (growing && (growing.deltaPct ?? 0) >= 0.2) {
    list.push({
      id: "termo", priority: 3, href: "/app/presenca#termos", actionLabel: "Ver termos",
      title: `Buscas por “${growing.term}” cresceram ${formatSignedPercent(growing.deltaPct)?.replace("+", "")} em ${formatMonth(data.keywordMonths.current, true)}`,
      detail: `Foram ${formatInt(growing.count ?? 0)} buscas que mostraram seu perfil, contra ${formatInt(growing.previous ?? 0)} no mês anterior. Vale destacar esse item nas fotos e na descrição do perfil.`,
    });
  }
  const recent = periodRange(reference, "30d").current;
  const plates = plateSummary(data, recent).filter(row => row.daysActive >= 14 && row.clickShare !== null)
    .sort((a, b) => (a.clickShare ?? 0) - (b.clickShare ?? 0));
  if (plates.length > 1) {
    const weakest = plates[0];
    list.push({
      id: "placa", priority: 3, href: "/app/relatorios#placas", actionLabel: "Ver placas",
      title: `A placa “${weakest.plate.label}” teve ${plural(weakest.reviewClicks, "clique", "cliques")} em Avaliar no Google em 30 dias`,
      detail: `É a menor proporção entre as placas: ${formatPercent(weakest.clickShare)} das aberturas do menu. Experimente outro ponto de contato, perto do caixa ou da saída.`,
    });
  }
  return list.sort((a, b) => a.priority - b.priority);
}

// Respondidas em até 48 h entre as avaliações do intervalo que já tiveram 48 h para resposta.
export function replyWithin48h(reviews: DemoReview[], range: DateRange, referenceDate: string) {
  const eligible = reviewsBetween(reviews, range).filter(review => daysBetween(review.date, referenceDate) >= 2);
  const within = eligible.filter(review => review.replyDate !== null && daysBetween(review.date, review.replyDate) <= 2).length;
  return { eligible: eligible.length, within, rate: eligible.length === 0 ? null : within / eligible.length };
}

// Ordenação da lista: mais recentes; notas mais baixas; ou sem resposta primeiro (as mais antigas esperando antes).
export function sortReviews(reviews: DemoReview[], sort: ReviewSort = "recent") {
  const byDate = (a: DemoReview, b: DemoReview) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date < b.date ? 1 : -1);
  const list = [...reviews];
  if (sort === "lowest") return list.sort((a, b) => a.rating - b.rating || byDate(a, b));
  if (sort === "pending") {
    return list.sort((a, b) => {
      const pendingA = a.replyDate === null, pendingB = b.replyDate === null;
      if (pendingA !== pendingB) return pendingA ? -1 : 1;
      return pendingA ? (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id.localeCompare(b.id)) : byDate(a, b);
    });
  }
  return list.sort(byDate);
}

// Período imediatamente anterior de mesma forma (12 semanas antes das 12 semanas; N meses antes dos N meses).
export function previousReviewBuckets(reviews: DemoReview[], current: ReviewBucket[], granularity: Granularity) {
  if (current.length === 0) return [];
  return reviewBuckets(reviews, addDays(current[0].start, -1), granularity, current.length);
}

export interface PeriodSummary { start: string; end: string; newReviews: number; newAverage: number | null; ratingStart: number | null; ratingEnd: number | null }
// Resumo de um conjunto de buckets: avaliações novas, média delas e a nota exibida no início e no fim.
export function summarizeBuckets(reviews: DemoReview[], buckets: ReviewBucket[]): PeriodSummary | null {
  if (buckets.length === 0) return null;
  return summarizeRange(reviews, { start: buckets[0].start, end: buckets[buckets.length - 1].end });
}
export function summarizeRange(reviews: DemoReview[], range: DateRange): PeriodSummary {
  const inside = reviewsBetween(reviews, range);
  return {
    ...range, newReviews: inside.length, newAverage: averageRating(inside),
    ratingStart: averageUntil(reviews, addDays(range.start, -1)), ratingEnd: averageUntil(reviews, range.end),
  };
}

export interface PaceComparison { since: string; beforeDays: number; afterDays: number; beforePerMonth: number; afterPerMonth: number; beforeAverage: number | null; afterAverage: number | null }
// Ritmo de avaliações (por 30 dias) e média das novas antes e depois de uma data (ex.: primeira placa).
// A janela "antes" tem o mesmo tamanho da janela "depois" (limitada a 180 dias). Coincidir no tempo não prova causa.
export function paceAround(reviews: DemoReview[], since: string, referenceDate: string): PaceComparison {
  const afterDays = Math.max(1, daysBetween(since, referenceDate) + 1);
  const beforeDays = Math.min(afterDays, 180);
  const after = reviewsBetween(reviews, { start: since, end: referenceDate });
  const before = reviewsBetween(reviews, { start: addDays(since, -beforeDays), end: addDays(since, -1) });
  return {
    since, beforeDays, afterDays,
    beforePerMonth: (before.length / beforeDays) * 30, afterPerMonth: (after.length / afterDays) * 30,
    beforeAverage: averageRating(before), afterAverage: averageRating(after),
  };
}

// Comparação justa: cada bucket anterior é cortado no mesmo número de dias do bucket atual correspondente
// (ex.: novembro até o dia 25 é comparado com maio até o dia 25, e não com maio inteiro).
export function alignPreviousBuckets(reviews: DemoReview[], current: ReviewBucket[], previous: ReviewBucket[]): ReviewBucket[] {
  return previous.map((bucket, index) => {
    const reference = current[index];
    if (!reference) return bucket;
    const span = daysBetween(reference.start, reference.end);
    const end = addDays(bucket.start, span) < bucket.end ? addDays(bucket.start, span) : bucket.end;
    if (end === bucket.end) return bucket;
    const inside = reviewsBetween(reviews, { start: bucket.start, end });
    return { ...bucket, end, count: inside.length, average: averageRating(inside), cumulativeAverage: averageUntil(reviews, end) };
  });
}
