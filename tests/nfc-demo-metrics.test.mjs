import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDemoNfcMetrics, isMetricsPeriod, DEMO_METRICS_BUSINESS, DEMO_METRICS_REFERENCE } from "../src/lib/nfc/demo-metrics.ts";
import { createDemoDataset, DEMO_REFERENCE_DATE } from "../src/lib/reviews/demo-data.ts";
import { periodRange, plateSummary } from "../src/lib/reviews/insights.ts";

test("Métricas simuladas: mesma empresa fictícia e mesma data de referência da Inteligência local", () => {
  assert.equal(DEMO_METRICS_BUSINESS, createDemoDataset().businessName);
  assert.equal(DEMO_METRICS_REFERENCE, DEMO_REFERENCE_DATE);
  assert.equal(buildDemoNfcMetrics(30).business, createDemoDataset().businessName);
});

test("Métricas simuladas: aberturas e cliques em Avaliar no Google batem com os resumos da Visão geral e de Relatórios", () => {
  const data = createDemoDataset();
  for (const [period, key] of [[7, "7d"], [30, "30d"], [90, "90d"]]) {
    const metrics = buildDemoNfcMetrics(period);
    const plates = plateSummary(data, periodRange(DEMO_REFERENCE_DATE, key).current);
    assert.equal(metrics.totals.opens, plates.reduce((sum, plate) => sum + plate.menuOpens, 0));
    assert.equal(metrics.reviewClicks, plates.reduce((sum, plate) => sum + plate.reviewClicks, 0));
    assert.equal(metrics.buttons.find(button => button.label === "Avaliar no Google").clicks, metrics.reviewClicks);
    assert.deepEqual(metrics.plates.map(plate => plate.opens), plates.map(plate => plate.menuOpens));
  }
});

test("Métricas simuladas: determinístico, um dia por dia do período e terminando na data de referência", () => {
  assert.deepEqual(buildDemoNfcMetrics(30), buildDemoNfcMetrics(30));
  for (const period of [7, 30, 90]) {
    const data = buildDemoNfcMetrics(period);
    assert.equal(data.days.length, period);
    assert.equal(data.days.at(-1).date, DEMO_METRICS_REFERENCE);
  }
});

test("Métricas simuladas: aberturas nunca passam dos acessos, e os totais batem com os dias, botões e placas", () => {
  for (const period of [7, 30, 90]) {
    const data = buildDemoNfcMetrics(period);
    for (const day of data.days) assert.ok(day.opens <= day.accesses && day.clicks >= 0);
    const sum = key => data.days.reduce((total, day) => total + day[key], 0);
    assert.deepEqual(data.totals, { accesses: sum("accesses"), opens: sum("opens"), clicks: sum("clicks") });
    assert.equal(data.buttons.reduce((total, button) => total + button.clicks, 0), data.totals.clicks);
    assert.equal(data.plates.reduce((total, plate) => total + plate.accesses, 0), data.totals.accesses);
    assert.ok(data.buttons.every((button, index, list) => index === 0 || list[index - 1].clicks >= button.clicks), "botões em ordem decrescente");
  }
});

test("Métricas simuladas: período válido só 7, 30 ou 90", () => {
  assert.equal(isMetricsPeriod("30"), true);
  assert.equal(isMetricsPeriod("15"), false);
  assert.equal(isMetricsPeriod(undefined), false);
});
