// Conjunto SIMULADO da Central de Inteligência Local (Avaliações).
// Nada aqui vem do Google: estabelecimento, unidades, avaliações, concorrentes e métricas são fictícios,
// gerados por PRNG de semente fixa e data de referência fixa, para que todos os indicadores sejam coerentes
// entre si (todos derivam dos mesmos registros elementares em insights.ts).

export type UnitId = "centro" | "jardins";
export type Stars = 1 | 2 | 3 | 4 | 5;

export interface DemoUnit { id: UnitId; name: string; openedOn: string }
export interface DemoReview {
  id: string; unitId: UnitId; date: string; rating: Stars; author: string;
  text: string | null; replyDate: string | null;
}
export interface DailyPerformance {
  date: string; unitId: UnitId; searchViews: number; mapsViews: number;
  calls: number; directions: number; websiteClicks: number;
}
// Termos mensais (o Google entrega por mês e oculta volumes abaixo de um limiar: count = null).
export interface MonthlyKeyword { month: string; term: string; count: number | null }
// activatedOn: data em que a placa foi ATIVADA no sistema. A instalação física pode ter sido em outra data (não é registrada).
export interface DemoPlate { id: string; label: string; unitId: UnitId; activatedOn: string }
export interface PlateDaily { date: string; plateId: string; menuOpens: number; reviewClicks: number }
export type CompetitorCategory = "Cafeteria" | "Padaria" | "Confeitaria";
export interface DemoCompetitor {
  id: string; name: string; category: CompetitorCategory; distanceKm: number; bearingDeg: number;
  rating: number; reviewCount: number;
}
export type GoalKind = "rating" | "newReviews" | "replyWithin48h";
export interface DemoGoal { id: string; kind: GoalKind; target: number; start: string; end: string }

export interface DemoDataset {
  simulated: true;
  businessName: string;
  category: CompetitorCategory;
  referenceDate: string;
  keywordThreshold: number;
  units: DemoUnit[];
  reviews: DemoReview[];
  performance: DailyPerformance[];
  keywordMonths: { current: string; previous: string };
  keywords: MonthlyKeyword[];
  plates: DemoPlate[];
  plateDaily: PlateDaily[];
  competitorOrigin: UnitId;
  competitors: DemoCompetitor[];
  goals: DemoGoal[];
}

export const DEMO_REFERENCE_DATE = "2026-11-25";
const DAY = 86_400_000;

export const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const pick = <T,>(random: () => number, list: readonly T[]) => list[Math.floor(random() * list.length)];
function weighted(random: () => number, weights: readonly [Stars, number][]): Stars {
  let roll = random();
  for (const [value, weight] of weights) { roll -= weight; if (roll <= 0) return value; }
  return weights[0][0];
}
// Contagem aproximadamente de Poisson (pequenos valores), sem dependências.
function poisson(random: () => number, mean: number) {
  const limit = Math.exp(-mean);
  let k = 0;
  let product = random();
  while (product > limit) { k++; product *= random(); }
  return k;
}

const units: DemoUnit[] = [
  { id: "centro", name: "Unidade Centro", openedOn: "2024-06-01" },
  { id: "jardins", name: "Unidade Jardins", openedOn: "2025-03-01" },
];

const plates: DemoPlate[] = [
  { id: "balcao-centro", label: "Balcão do caixa", unitId: "centro", activatedOn: "2026-08-04" },
  { id: "mesa-janela", label: "Mesa da janela", unitId: "centro", activatedOn: "2026-08-04" },
  { id: "balcao-jardins", label: "Balcão", unitId: "jardins", activatedOn: "2026-09-15" },
  { id: "area-externa", label: "Área externa", unitId: "jardins", activatedOn: "2026-10-20" },
];

// Ritmo mensal de avaliações e distribuição de notas por unidade (antes/depois da primeira placa).
const reviewModel: Record<UnitId, { before: number; after: number; switchOn: string; weights: [Stars, number][] }> = {
  centro: { before: 3.2, after: 9, switchOn: "2026-08-04", weights: [[5, 0.78], [4, 0.15], [3, 0.03], [2, 0.02], [1, 0.02]] },
  jardins: { before: 2.0, after: 5.5, switchOn: "2026-09-15", weights: [[5, 0.66], [4, 0.2], [3, 0.08], [2, 0.03], [1, 0.03]] },
};

const firstNames = ["Ana", "Bruno", "Carla", "Diego", "Elisa", "Fábio", "Gabriela", "Heitor", "Isabela", "João", "Larissa", "Marcos",
  "Natália", "Otávio", "Paula", "Rafael", "Sofia", "Tiago", "Vanessa", "William"] as const;
const lastInitials = "ABCDFGLMNPRSTV";
const texts = {
  positive: [
    "Café coado no ponto e atendimento muito simpático. Voltarei com certeza.",
    "Pão de queijo quentinho e ambiente tranquilo para trabalhar.",
    "Melhor brunch da região. A torrada de fermentação natural é ótima.",
    "Equipe atenciosa, pedido saiu rápido mesmo com a casa cheia.",
    "Cappuccino excelente e preço justo.",
    "Lugar aconchegante, ótimo para encontrar amigos no fim de tarde.",
  ],
  neutral: [
    "Comida boa, mas demorou mais de 20 minutos para chegar.",
    "Café gostoso, porém o salão estava barulhento.",
    "Bom atendimento, achei o preço do brunch um pouco alto.",
  ],
  negative: [
    "Esperei 40 minutos e o pedido veio errado.",
    "Mesa suja e ninguém veio atender. Decepcionante.",
    "Cobraram um item que não pedi e não resolveram no caixa.",
  ],
} as const;

function generateReviews(random: () => number): DemoReview[] {
  const reviews: DemoReview[] = [];
  for (const unit of units) {
    const model = reviewModel[unit.id];
    for (let date = unit.openedOn; date <= DEMO_REFERENCE_DATE; date = addDays(date, 1)) {
      const monthly = date >= model.switchOn ? model.after : model.before;
      if (random() >= monthly / 30) continue;
      const rating = weighted(random, model.weights);
      const age = daysBetween(date, DEMO_REFERENCE_DATE);
      const replyChance = age > 60 ? 1 : age > 21 ? 0.9 : 0.55;
      let replyDate: string | null = null;
      if (random() < replyChance) {
        const delay = Math.floor(random() * (rating <= 2 ? 6 : 4));
        const candidate = addDays(date, Math.min(delay, age));
        replyDate = candidate;
      }
      const band = rating >= 4 ? "positive" : rating === 3 ? "neutral" : "negative";
      const text = random() < 0.62 || rating <= 3 ? pick(random, texts[band]) : null;
      reviews.push({
        id: `${unit.id}-${date}-${reviews.length}`, unitId: unit.id, date, rating,
        author: `${pick(random, firstNames)} ${lastInitials[Math.floor(random() * lastInitials.length)]}.`,
        text, replyDate,
      });
    }
  }
  return reviews.sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date < b.date ? 1 : -1));
}

const performanceModel: Record<UnitId, { search: number; maps: number; calls: number; directions: number; website: number }> = {
  centro: { search: 95, maps: 140, calls: 2.1, directions: 6.2, website: 3.6 },
  jardins: { search: 58, maps: 108, calls: 1.4, directions: 4.1, website: 2.2 },
};

function generatePerformance(random: () => number): DailyPerformance[] {
  const rows: DailyPerformance[] = [];
  const first = addDays(DEMO_REFERENCE_DATE, -729);
  for (const unit of units) {
    const model = performanceModel[unit.id];
    const start = unit.openedOn > first ? unit.openedOn : first;
    for (let date = start; date <= DEMO_REFERENCE_DATE; date = addDays(date, 1)) {
      const growth = 1 + daysBetween(first, date) * 0.0006;
      const weekend = [0, 6].includes(weekday(date));
      const noise = () => 0.85 + random() * 0.3;
      rows.push({
        date, unitId: unit.id,
        searchViews: Math.round(model.search * growth * (weekend ? 0.9 : 1.05) * noise()),
        mapsViews: Math.round(model.maps * growth * (weekend ? 1.3 : 0.95) * noise()),
        calls: poisson(random, model.calls * growth),
        directions: poisson(random, model.directions * growth * (weekend ? 1.4 : 1)),
        websiteClicks: poisson(random, model.website * growth),
      });
    }
  }
  return rows;
}

const plateModel: Record<string, { opens: number; reviewShare: number }> = {
  "balcao-centro": { opens: 9, reviewShare: 0.12 },
  "mesa-janela": { opens: 4, reviewShare: 0.18 },
  "balcao-jardins": { opens: 6, reviewShare: 0.1 },
  "area-externa": { opens: 2.5, reviewShare: 0.06 },
};

function generatePlateDaily(random: () => number): PlateDaily[] {
  const rows: PlateDaily[] = [];
  for (const plate of plates) {
    const model = plateModel[plate.id];
    for (let date = plate.activatedOn; date <= DEMO_REFERENCE_DATE; date = addDays(date, 1)) {
      const menuOpens = poisson(random, model.opens * ([0, 6].includes(weekday(date)) ? 1.4 : 1));
      let reviewClicks = 0;
      for (let index = 0; index < menuOpens; index++) if (random() < model.reviewShare) reviewClicks++;
      rows.push({ date, plateId: plate.id, menuOpens, reviewClicks });
    }
  }
  return rows;
}

// Termos dos dois últimos meses completos (soma das duas unidades).
const keywordMonths = { current: "2026-10", previous: "2026-09" };
const keywordCounts: [string, number | null, number | null][] = [
  ["cafeteria perto de mim", 412, 366],
  ["café exemplo", 238, 221],
  ["brunch", 167, 109],
  ["café da manhã centro", 121, 118],
  ["pão de fermentação natural", 64, 71],
  ["café especial", 47, 38],
  ["cafeteria para trabalhar", 31, null],
  ["cappuccino", null, 22],
];

const competitors: DemoCompetitor[] = [
  { id: "c1", name: "Café do Largo", category: "Cafeteria", distanceKm: 0.35, bearingDeg: 40, rating: 4.4, reviewCount: 312 },
  { id: "c2", name: "Grão Torrado", category: "Cafeteria", distanceKm: 0.6, bearingDeg: 130, rating: 4.7, reviewCount: 189 },
  { id: "c3", name: "Padaria Trigo Fino", category: "Padaria", distanceKm: 0.8, bearingDeg: 250, rating: 4.3, reviewCount: 540 },
  { id: "c4", name: "Doce Ponto Confeitaria", category: "Confeitaria", distanceKm: 1.1, bearingDeg: 320, rating: 4.8, reviewCount: 96 },
  { id: "c5", name: "Café Esquina 12", category: "Cafeteria", distanceKm: 1.4, bearingDeg: 200, rating: 4.1, reviewCount: 77 },
  { id: "c6", name: "Empório Manhã", category: "Padaria", distanceKm: 1.7, bearingDeg: 70, rating: 4.5, reviewCount: 260 },
  { id: "c7", name: "Coado & Cia", category: "Cafeteria", distanceKm: 2.3, bearingDeg: 290, rating: 4.6, reviewCount: 142 },
  { id: "c8", name: "Pão da Vila", category: "Padaria", distanceKm: 2.7, bearingDeg: 160, rating: 4.2, reviewCount: 410 },
];

const goals: DemoGoal[] = [
  { id: "nota", kind: "rating", target: 4.6, start: "2026-10-01", end: "2026-12-31" },
  { id: "volume", kind: "newReviews", target: 60, start: "2026-10-01", end: "2026-12-31" },
  { id: "resposta", kind: "replyWithin48h", target: 1, start: "2026-10-01", end: "2026-12-31" },
];

export const DEMO_SEED = 1547;
let cached: DemoDataset | null = null;

// Determinístico: a mesma semente sempre gera o mesmo conjunto.
export function createDemoDataset(): DemoDataset {
  cached ??= buildDemoDataset(DEMO_SEED);
  return cached;
}

// Exposto para os testes; a página usa sempre createDemoDataset().
export function buildDemoDataset(seed: number): DemoDataset {
  const random = mulberry32(seed);
  const reviews = generateReviews(random);
  const performance = generatePerformance(random);
  const plateDaily = generatePlateDaily(random);
  return {
    simulated: true,
    businessName: "Café Exemplo",
    category: "Cafeteria",
    referenceDate: DEMO_REFERENCE_DATE,
    keywordThreshold: 15,
    units,
    reviews,
    performance,
    keywordMonths,
    keywords: keywordCounts.flatMap(([term, current, previous]) => [
      { month: keywordMonths.current, term, count: current },
      { month: keywordMonths.previous, term, count: previous },
    ]),
    plates,
    plateDaily,
    competitorOrigin: "centro",
    competitors,
    goals,
  };
}

// Texto SIMULADO da resposta do proprietário, derivado do id (não consome o PRNG: nenhum número muda).
const replyTexts = {
  positive: [
    "Obrigado pela visita e pelo carinho! Esperamos você de novo em breve.",
    "Que bom que gostou! Vamos contar para a equipe da cozinha.",
    "Muito obrigado! Seu comentário faz o nosso dia.",
  ],
  neutral: [
    "Obrigado pelo retorno. Já estamos revendo o tempo de preparo nos horários de pico.",
    "Agradecemos a sinceridade. Vamos melhorar esse ponto e esperamos surpreender na próxima visita.",
  ],
  negative: [
    "Sentimos muito pela experiência. Falamos com a equipe e gostaríamos de conversar: chame a gerência no balcão.",
    "Pedimos desculpas. O valor foi revisto e o caixa recebeu nova orientação. Conte com a gente para corrigir.",
  ],
} as const;
export function demoReplyText(review: DemoReview): string | null {
  if (!review.replyDate) return null;
  const band = review.rating >= 4 ? "positive" : review.rating === 3 ? "neutral" : "negative";
  let hash = 0;
  for (const char of review.id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return replyTexts[band][hash % replyTexts[band].length];
}
