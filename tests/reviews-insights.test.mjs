import assert from "node:assert/strict";
import test from "node:test";
import { addDays, createDemoDataset, daysBetween } from "../src/lib/reviews/demo-data.ts";
import {
  averageRating, buildRecommendations, compare, competitorsWithin, filterReviews, goalProgress, ownCompetitorEntry, pendingReplies,
  periodRange, plateSummary, ratingDistribution, ratingSum, reviewBuckets, reviewsBetween, sumPerformance, unitSummary,
} from "../src/lib/reviews/insights.ts";
import { formatRating, formatSignedPercent } from "../src/lib/reviews/format.ts";

const data = createDemoDataset();
const reference = data.referenceDate;

test("conjunto simulado: determinístico, marcado e sem datas futuras", () => {
  assert.equal(data.simulated, true);
  assert.equal(createDemoDataset(), data);
  assert.ok(data.reviews.length > 100);
  for (const review of data.reviews) {
    assert.ok(review.date <= reference);
    if (review.replyDate) assert.ok(review.replyDate >= review.date && review.replyDate <= reference);
  }
  for (const row of data.plateDaily) assert.ok(row.reviewClicks <= row.menuOpens);
});

test("distribuição por estrelas soma o total e reproduz a média", () => {
  const rows = ratingDistribution(data.reviews);
  assert.equal(rows.reduce((sum, row) => sum + row.count, 0), data.reviews.length);
  const weighted = rows.reduce((sum, row) => sum + row.stars * row.count, 0);
  assert.equal(weighted, ratingSum(data.reviews));
  assert.ok(Math.abs(rows.reduce((sum, row) => sum + row.share, 0) - 1) < 1e-9);
  assert.deepEqual(ratingDistribution([]).map(row => row.share), [0, 0, 0, 0, 0]);
  assert.equal(averageRating([]), null);
});

test("períodos contíguos e sem sobreposição", () => {
  const period = periodRange(reference, "30d");
  assert.equal(period.current.end, reference);
  assert.equal(daysBetween(period.current.start, period.current.end), 29);
  assert.equal(addDays(period.previous.end, 1), period.current.start);
  assert.equal(daysBetween(period.previous.start, period.previous.end), 29);
});

test("comparação sem base anterior não gera percentual", () => {
  assert.deepEqual(compare(5, 0), { current: 5, previous: 0, delta: 5, deltaPct: null });
  assert.equal(compare(12, 10).deltaPct, 0.2);
  assert.equal(formatSignedPercent(null), null);
  assert.equal(formatSignedPercent(-0.25), "−25%");
});

test("pendências correspondem às avaliações sem resposta", () => {
  const pending = pendingReplies(data.reviews, reference);
  assert.equal(pending.total, data.reviews.filter(review => review.replyDate === null).length);
  assert.ok(pending.over48h <= pending.total && pending.negative <= pending.total);
  const filtered = filterReviews(data.reviews, { period: "all", stars: [], reply: "pending", unit: "all" }, reference);
  assert.equal(filtered.length, pending.total);
});

test("filtro pela URL: estrelas combinadas, valores inválidos ignorados", async () => {
  const { parseReviewFilter, reviewFilterQuery } = await import("../src/lib/reviews/insights.ts");
  const filter = parseReviewFilter({ estrelas: "1,2,9,2", resposta: "pendente", periodo: "xx", unidade: "centro" });
  assert.deepEqual(filter, { period: "all", stars: [2, 1], reply: "pending", unit: "centro", sort: "recent", search: "" });
  assert.deepEqual(reviewFilterQuery(filter), { estrelas: "2,1", resposta: "pendente", unidade: "centro" });
  assert.deepEqual(parseReviewFilter({ estrelas: "1,2,3,4,5" }).stars, []);
});

test("recomendações apontam para as páginas donas do dado", async () => {
  const { buildRecommendations } = await import("../src/lib/reviews/insights.ts");
  for (const item of buildRecommendations(data)) assert.match(item.href, /^\/app(\/(avaliacoes|presenca|relatorios))?([?#].*)?$/);
});

test("filtros combinados e lista vazia", () => {
  const negatives = filterReviews(data.reviews, { period: "all", stars: [2, 1], reply: "all", unit: "all" }, reference);
  assert.ok(negatives.every(review => review.rating <= 2));
  const recent = filterReviews(data.reviews, { period: "7d", stars: [], reply: "all", unit: "centro" }, reference);
  assert.ok(recent.every(review => review.unitId === "centro" && review.date >= addDays(reference, -6)));
  assert.deepEqual(filterReviews([], { period: "all", stars: [], reply: "all", unit: "all" }, reference), []);
});

test("buckets semanais somam as avaliações do intervalo e a média acumulada final é a nota atual", () => {
  const buckets = reviewBuckets(data.reviews, reference, "week", 12);
  assert.equal(buckets.length, 12);
  const covered = reviewsBetween(data.reviews, { start: buckets[0].start, end: reference }).length;
  assert.equal(buckets.reduce((sum, bucket) => sum + bucket.count, 0), covered);
  assert.equal(buckets.at(-1).cumulativeAverage, averageRating(data.reviews));
  const months = reviewBuckets(data.reviews, reference, "month", 12);
  assert.equal(months.at(-1).start, "2026-11-01");
  assert.equal(months.at(-1).end, reference);
});

test("totais por unidade e por placa fecham com o total geral", () => {
  const period = periodRange(reference, "30d");
  const units = unitSummary(data, period);
  assert.equal(units.reduce((sum, unit) => sum + unit.total, 0), data.reviews.length);
  assert.equal(units.reduce((sum, unit) => sum + unit.newInRange, 0), reviewsBetween(data.reviews, period.current).length);
  assert.equal(units.reduce((sum, unit) => sum + unit.views, 0), sumPerformance(data.performance, period.current).views);
  const plates = plateSummary(data, period.current);
  assert.equal(units.reduce((sum, unit) => sum + unit.reviewClicks, 0), plates.reduce((sum, row) => sum + row.reviewClicks, 0));
  const totals = sumPerformance(data.performance, period.current);
  assert.equal(totals.views, totals.searchViews + totals.mapsViews);
  assert.equal(totals.actions, totals.calls + totals.directions + totals.websiteClicks);
});

test("meta de nota: avaliações 5 estrelas necessárias levam exatamente à meta", () => {
  const goal = data.goals.find(item => item.kind === "rating");
  const progress = goalProgress(goal, data);
  if (progress.met) {
    assert.equal(progress.fiveStarsNeeded, 0);
  } else {
    const n = progress.fiveStarsNeeded;
    const sum = ratingSum(data.reviews);
    const count = data.reviews.length;
    assert.ok((sum + 5 * n) / (count + n) >= goal.target - 1e-9);
    assert.ok((sum + 5 * (n - 1)) / (count + n - 1) < goal.target);
  }
  const reached = goalProgress({ ...goal, target: 3 }, data);
  assert.equal(reached.met, true);
  assert.equal(reached.fiveStarsNeeded, 0);
  assert.equal(reached.ratio, 1);
});

test("meta de volume e de resposta usam o mesmo intervalo", () => {
  const volume = goalProgress(data.goals.find(item => item.kind === "newReviews"), data);
  const goal = data.goals.find(item => item.kind === "newReviews");
  assert.equal(volume.current, reviewsBetween(data.reviews, { start: goal.start, end: reference }).length);
  assert.equal(volume.remaining, Math.max(0, goal.target - volume.current));
  const reply = goalProgress(data.goals.find(item => item.kind === "replyWithin48h"), data);
  assert.ok(reply.within <= reply.eligible);
  assert.ok(reply.current >= 0 && reply.current <= 1);
});

test("concorrência: raio, categoria e a própria empresa calculada das avaliações", () => {
  const own = ownCompetitorEntry(data);
  const centro = data.reviews.filter(review => review.unitId === "centro");
  assert.equal(own.reviewCount, centro.length);
  assert.equal(formatRating(own.rating), formatRating(averageRating(centro)));
  const near = competitorsWithin(data.competitors, 1, "Cafeteria");
  assert.ok(near.every(item => item.distanceKm <= 1 && item.category === "Cafeteria"));
  assert.deepEqual(competitorsWithin(data.competitors, 0.1, "all"), []);
});

test("recomendações citam números calculados e nunca somam cliques a avaliações", () => {
  const list = buildRecommendations(data);
  assert.ok(list.length >= 3);
  assert.deepEqual(list.map(item => item.priority), [...list.map(item => item.priority)].sort());
  for (const item of list) {
    assert.doesNotMatch(`${item.title} ${item.detail}`, /NaN|Infinity|undefined/);
    assert.doesNotMatch(`${item.title} ${item.detail}`, /convers/i);
  }
});

test("projeção com duas casas nunca arredonda para cima", async () => {
  const { formatRatingPrecise } = await import("../src/lib/reviews/format.ts");
  assert.equal(formatRatingPrecise(4.6), "4,60");
  assert.equal(formatRatingPrecise(4.5889), "4,58");
});

test("datas relativas e respostas simuladas", async () => {
  const { formatRelative } = await import("../src/lib/reviews/format.ts");
  const { demoReplyText } = await import("../src/lib/reviews/demo-data.ts");
  assert.equal(formatRelative("2026-11-25", "2026-11-25"), "hoje");
  assert.equal(formatRelative("2026-11-24", "2026-11-25"), "ontem");
  assert.equal(formatRelative("2026-11-11", "2026-11-25"), "há 2 semanas");
  assert.equal(formatRelative("2025-11-20", "2026-11-25"), "há 1 ano");
  for (const review of data.reviews) assert.equal(demoReplyText(review) === null, review.replyDate === null);
});

test("resposta em até 48 h por intervalo coincide com a meta do trimestre", async () => {
  const { replyWithin48h } = await import("../src/lib/reviews/insights.ts");
  const goal = data.goals.find(item => item.kind === "replyWithin48h");
  const byRange = replyWithin48h(data.reviews, { start: goal.start, end: reference }, reference);
  const progress = goalProgress(goal, data);
  assert.equal(byRange.within, progress.within);
  assert.equal(byRange.eligible, progress.eligible);
  assert.equal(replyWithin48h([], { start: reference, end: reference }, reference).rate, null);
});

test("busca sem acento, ordenação e parâmetros de URL", async () => {
  const { filterReviews, parseReviewFilter, reviewFilterQuery, sortReviews } = await import("../src/lib/reviews/insights.ts");
  const found = filterReviews(data.reviews, { period: "all", stars: [], reply: "all", unit: "all", search: "DEMOROU" }, reference);
  assert.ok(found.length > 0 && found.every(review => /demor/i.test(review.text ?? "")));
  const lowest = sortReviews(data.reviews, "lowest");
  assert.ok(lowest.every((review, index) => index === 0 || lowest[index - 1].rating <= review.rating));
  const pendingFirst = sortReviews(data.reviews, "pending");
  const firstReplied = pendingFirst.findIndex(review => review.replyDate !== null);
  assert.ok(pendingFirst.slice(0, firstReplied).every(review => review.replyDate === null));
  assert.ok(pendingFirst.slice(firstReplied).every(review => review.replyDate !== null));
  assert.equal(sortReviews(data.reviews).length, data.reviews.length);
  const parsed = parseReviewFilter({ ordem: "notas-baixas", busca: "  café  " });
  assert.equal(parsed.sort, "lowest");
  assert.equal(parsed.search, "café");
  assert.deepEqual(reviewFilterQuery(parsed), { ordem: "notas-baixas", busca: "café" });
  assert.equal(parseReviewFilter({ ordem: "x", busca: "a".repeat(200) }).search.length, 80);
});

test("evolução: período anterior contíguo, resumo e ritmo em torno da placa", async () => {
  const { reviewBuckets, previousReviewBuckets, summarizeBuckets, paceAround } = await import("../src/lib/reviews/insights.ts");
  for (const [granularity, count] of [["week", 12], ["month", 6], ["month", 12]]) {
    const current = reviewBuckets(data.reviews, reference, granularity, count);
    const previous = previousReviewBuckets(data.reviews, current, granularity);
    assert.equal(previous.length, count);
    assert.equal(addDays(previous.at(-1).end, 1), current[0].start);
    const summary = summarizeBuckets(data.reviews, current);
    assert.equal(summary.newReviews, current.reduce((sum, bucket) => sum + bucket.count, 0));
    assert.equal(summary.ratingEnd, averageRating(data.reviews));
  }
  assert.equal(summarizeBuckets(data.reviews, []), null);
  const first = data.plates.map(plate => plate.activatedOn).sort()[0];
  const pace = paceAround(data.reviews, first, reference);
  const after = reviewsBetween(data.reviews, { start: first, end: reference }).length;
  assert.ok(Math.abs(pace.afterPerMonth - (after / pace.afterDays) * 30) < 1e-9);
  assert.equal(pace.beforeDays, Math.min(pace.afterDays, 180));
});

test("comparação justa: buckets anteriores com o mesmo número de dias e média arredondada", async () => {
  const { reviewBuckets, previousReviewBuckets, alignPreviousBuckets } = await import("../src/lib/reviews/insights.ts");
  const { formatAverage, formatRatingPrecise } = await import("../src/lib/reviews/format.ts");
  const current = reviewBuckets(data.reviews, reference, "month", 6);
  const aligned = alignPreviousBuckets(data.reviews, current, previousReviewBuckets(data.reviews, current, "month"));
  aligned.forEach((bucket, index) => {
    const currentDays = daysBetween(current[index].start, current[index].end);
    assert.ok(daysBetween(bucket.start, bucket.end) <= currentDays);
    assert.equal(bucket.count, reviewsBetween(data.reviews, bucket).length);
  });
  assert.equal(aligned.at(-1).end.slice(8), current.at(-1).end.slice(8));
  const weeks = reviewBuckets(data.reviews, reference, "week", 12);
  const previousWeeks = previousReviewBuckets(data.reviews, weeks, "week");
  assert.deepEqual(alignPreviousBuckets(data.reviews, weeks, previousWeeks), previousWeeks);
  assert.equal(formatAverage(4.526), "4,53");
  assert.equal(formatRatingPrecise(4.526), "4,52");
});
