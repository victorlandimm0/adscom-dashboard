import { createDemoDataset, DEMO_REFERENCE_DATE } from "../reviews/demo-data.ts";
import { inRange, periodRange, unitName, type PeriodKey } from "../reviews/insights.ts";

// Métricas do NFC SIMULADAS (Ecossistema, Etapa 3; unificadas em 27/11/2026). A coleta de eventos (P8) foi
// aprovada mas NÃO existe: nada aqui vem do banco. Fonte ÚNICA da demonstração: o mesmo estabelecimento
// fictício da Inteligência local (createDemoDataset: empresa, unidades, placas, datas de ativação, aberturas
// do menu e cliques em Avaliar no Google). Assim a Visão geral, Relatórios e Métricas mostram os mesmos números.
// O dataset não modela acessos nem os outros botões: eles são DERIVADOS de forma determinística das aberturas
// (acessos >= aberturas, porque nem todo acesso exibe o menu; cliques em outros botões por pesos fixos).
// Regras do P8: eventos não são pessoas (sem "visitantes únicos"); clique em Avaliar no Google não é avaliação.

export const DEMO_METRICS_REFERENCE = DEMO_REFERENCE_DATE;
export const DEMO_METRICS_BUSINESS = createDemoDataset().businessName;
export const metricsPeriods = [7, 30, 90] as const;
export type MetricsPeriod = (typeof metricsPeriods)[number];
export const isMetricsPeriod = (value: unknown): boolean => typeof value === "string" && metricsPeriods.some(period => String(period) === value);

export type DemoDay = { date: string; accesses: number; opens: number; clicks: number };
export type DemoTotals = { accesses: number; opens: number; clicks: number };
export type DemoNfcMetrics = {
  period: MetricsPeriod; business: string; days: DemoDay[]; totals: DemoTotals; previous: DemoTotals;
  reviewClicks: number;
  buttons: { label: string; kind: string; clicks: number }[];
  plates: { label: string; accesses: number; opens: number }[];
};

const periodKey: Record<MetricsPeriod, PeriodKey> = { 7: "7d", 30: "30d", 90: "90d" };

// Fração estável por (data, placa, canal), sem consumir o gerador do dataset (que ficaria diferente).
function fraction(...parts: string[]) {
  let hash = 2166136261;
  for (const char of parts.join("|")) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return hash / 4294967296;
}

const otherButtons = [
  { label: "Cardápio", kind: "Link", weight: 34 },
  { label: "WhatsApp", kind: "Conversa", weight: 22 },
  { label: "Instagram", kind: "Rede social", weight: 14 },
  { label: "Pix", kind: "Pagamento", weight: 8 },
  { label: "Wi-Fi", kind: "Rede", weight: 6 },
  { label: "Como chegar", kind: "Localização", weight: 4 },
];

// Distribui um total inteiro por pesos (maiores restos), sem perder nem sobrar unidade.
function distribute(total: number, weights: number[]) {
  const sum = weights.reduce((acc, weight) => acc + weight, 0);
  const raw = weights.map(weight => (total * weight) / sum);
  const counts = raw.map(Math.floor);
  let rest = total - counts.reduce((acc, count) => acc + count, 0);
  raw.map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index)
    .forEach(({ index }) => { if (rest > 0) { counts[index]++; rest--; } });
  return counts;
}

type PlateDay = { date: string; plateId: string; opens: number; accesses: number; reviewClicks: number; otherClicks: number };
let cache: PlateDay[] | null = null;
function plateDays(): PlateDay[] {
  cache ??= createDemoDataset().plateDaily.map(row => ({
    date: row.date, plateId: row.plateId, opens: row.menuOpens, reviewClicks: row.reviewClicks,
    accesses: row.menuOpens + Math.round(row.menuOpens * (0.08 + 0.12 * fraction(row.date, row.plateId, "acesso"))),
    otherClicks: Math.round(row.menuOpens * (0.35 + 0.25 * fraction(row.date, row.plateId, "clique"))),
  }));
  return cache;
}

const totalsOf = (rows: PlateDay[]): DemoTotals => rows.reduce(
  (acc, row) => ({ accesses: acc.accesses + row.accesses, opens: acc.opens + row.opens, clicks: acc.clicks + row.reviewClicks + row.otherClicks }),
  { accesses: 0, opens: 0, clicks: 0 });

export function buildDemoNfcMetrics(period: MetricsPeriod): DemoNfcMetrics {
  const data = createDemoDataset();
  const range = periodRange(DEMO_REFERENCE_DATE, periodKey[period]);
  const rows = plateDays().filter(row => inRange(row.date, range.current));
  const days: DemoDay[] = [];
  for (let index = 0; index < period; index++) {
    const date = new Date(Date.parse(`${range.current.start}T00:00:00Z`) + index * 86_400_000).toISOString().slice(0, 10);
    const totals = totalsOf(rows.filter(row => row.date === date));
    days.push({ date, ...totals });
  }
  const totals = totalsOf(rows);
  const reviewClicks = rows.reduce((sum, row) => sum + row.reviewClicks, 0);
  const others = distribute(totals.clicks - reviewClicks, otherButtons.map(button => button.weight));
  return {
    period, business: data.businessName, days, totals, reviewClicks,
    previous: totalsOf(plateDays().filter(row => inRange(row.date, range.previous))),
    buttons: [{ label: "Avaliar no Google", kind: "Avaliação", clicks: reviewClicks },
      ...otherButtons.map((button, index) => ({ label: button.label, kind: button.kind, clicks: others[index] }))]
      .sort((a, b) => b.clicks - a.clicks),
    plates: data.plates.map(plate => {
      const own = rows.filter(row => row.plateId === plate.id);
      return { label: `${plate.label}, ${unitName(data.units, plate.unitId)}`,
        accesses: own.reduce((sum, row) => sum + row.accesses, 0), opens: own.reduce((sum, row) => sum + row.opens, 0) };
    }),
  };
}
