import { MAX_PLATES_PER_ORDER, priceOrder } from "./pricing.ts";

// Catálogo e dados FICTÍCIOS da Loja (protótipo visual, 27/11/2026). Os três modelos existem na política comercial,
// mas nomes, imagens, materiais e medidas ainda não foram confirmados: aqui só "Modelo 1/2/3", sem especificações.
// Estoque, frete e pedidos são simulados e nunca vêm do banco.

export type ModelId = "modelo-1" | "modelo-2" | "modelo-3";
export type StoreModel = { id: ModelId; number: 1 | 2 | 3; name: string; simulatedStock: number };

export const storeModels: StoreModel[] = [
  { id: "modelo-1", number: 1, name: "Modelo 1", simulatedStock: 34 },
  { id: "modelo-2", number: 2, name: "Modelo 2", simulatedStock: 6 },
  { id: "modelo-3", number: 3, name: "Modelo 3", simulatedStock: 18 },
];
export const isModelId = (value: unknown): value is ModelId => storeModels.some(model => model.id === value);
export const modelById = (id: ModelId) => storeModels.find(model => model.id === id)!;

export type Cart = Partial<Record<ModelId, number>>;
export const cartQuantity = (cart: Cart) => storeModels.reduce((sum, model) => sum + (cart[model.id] ?? 0), 0);

// Máximo que o modelo aceita agora: limite do pedido (somando os outros modelos) e estoque simulado do modelo.
export function maxForModel(cart: Cart, id: ModelId) {
  const others = cartQuantity(cart) - (cart[id] ?? 0);
  return Math.max(0, Math.min(MAX_PLATES_PER_ORDER - others, modelById(id).simulatedStock));
}

export const stockLabel = (stock: number) => (stock === 0 ? "Sem estoque" : stock <= 8 ? `Últimas ${stock} unidades` : "Em estoque");

// ===== Frete SIMULADO por CEP (a regra real ainda não existe) =====
export type ShippingOption = { id: "economico" | "expresso"; label: string; minDays: number; maxDays: number; cents: number };
export const PREPARATION_DAYS = { min: 2, max: 3 } as const;
export const normalizeCep = (value: string) => value.replace(/\D/g, "").slice(0, 8);
export const formatCep = (digits: string) => (digits.length > 5 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits);

export function simulateShipping(cep: string, quantity: number): ShippingOption[] | null {
  const digits = normalizeCep(cep);
  if (digits.length !== 8 || /^(\d)\1{7}$/.test(digits) || quantity < 1) return null;
  const region = Number(digits[0]);
  const distance = region <= 3 ? 0 : region <= 6 ? 1 : 2;
  const extra = Math.max(0, quantity - 1) * 90;
  return [
    { id: "economico", label: "Econômico", minDays: 4 + distance * 2, maxDays: 7 + distance * 2, cents: 1890 + distance * 700 + extra },
    { id: "expresso", label: "Expresso", minDays: 1 + distance, maxDays: 3 + distance, cents: 3490 + distance * 1100 + extra },
  ];
}

// ===== Pedidos FICTÍCIOS de Meus Pedidos =====
export type OrderStatus = "received" | "paid" | "preparing" | "shipped" | "delivered";
export const orderSteps: { id: OrderStatus; label: string }[] = [
  { id: "received", label: "Pedido recebido" },
  { id: "paid", label: "Pagamento confirmado" },
  { id: "preparing", label: "Em preparação" },
  { id: "shipped", label: "Postado" },
  { id: "delivered", label: "Entregue" },
];
export type DemoOrder = {
  id: string; createdOn: string; items: Cart; status: OrderStatus; shippingCents: number; shippingLabel: string;
  unitHint: string | null; source: "fictitious" | "session";
};

export const fictitiousOrders: DemoOrder[] = [
  { id: "ADS-2026-0412", createdOn: "2026-11-21", items: { "modelo-1": 2, "modelo-3": 1 }, status: "preparing", shippingCents: 2590, shippingLabel: "Econômico", unitHint: null, source: "fictitious" },
  { id: "ADS-2026-0377", createdOn: "2026-10-30", items: { "modelo-2": 4 }, status: "delivered", shippingCents: 3760, shippingLabel: "Expresso", unitHint: null, source: "fictitious" },
  { id: "ADS-2026-0301", createdOn: "2026-09-12", items: { "modelo-1": 1 }, status: "delivered", shippingCents: 1890, shippingLabel: "Econômico", unitHint: null, source: "fictitious" },
];

export const orderTotals = (order: Pick<DemoOrder, "items" | "shippingCents">) => {
  const price = priceOrder(cartQuantity(order.items));
  const plates = price.status === "ok" ? price.totalCents : 0;
  return { quantity: cartQuantity(order.items), platesCents: plates, totalCents: plates + order.shippingCents, price };
};
