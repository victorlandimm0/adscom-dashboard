"use client";

import { useSyncExternalStore } from "react";
import { cartQuantity, isModelId, maxForModel, type Cart, type DemoOrder, type ModelId } from "@/lib/nfc/store/catalog";

// Estado do protótipo da Loja SÓ no navegador (sessionStorage desta aba): seleção de placas e pedidos de
// demonstração. Nada vai ao servidor, ao banco ou a qualquer meio de pagamento; fechar a aba apaga tudo.
const KEY = "adscom-loja-demo-v1";
type State = { cart: Cart; orders: DemoOrder[] };
const empty: State = { cart: {}, orders: [] };
const listeners = new Set<() => void>();
let cache: { raw: string | null; state: State } = { raw: null, state: empty };

function read(): State {
  if (typeof window === "undefined") return empty;
  const raw = window.sessionStorage.getItem(KEY);
  if (raw === cache.raw) return cache.state;
  let state = empty;
  try {
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object") {
      const cart: Cart = {};
      for (const [id, qty] of Object.entries(parsed.cart ?? {})) if (isModelId(id) && Number.isInteger(qty) && (qty as number) > 0) cart[id] = qty as number;
      state = { cart, orders: Array.isArray(parsed.orders) ? parsed.orders : [] };
    }
  } catch { state = empty; }
  cache = { raw, state };
  return state;
}
function write(next: State) {
  window.sessionStorage.setItem(KEY, JSON.stringify(next));
  listeners.forEach(listener => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => { if (event.key === KEY) listener(); };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(listener); window.removeEventListener("storage", onStorage); };
}

export function useStore() {
  const state = useSyncExternalStore(subscribe, read, () => empty);
  // Toda alteração respeita o limite do pedido (20, somando os modelos) e o estoque simulado do modelo.
  const setQuantity = (id: ModelId, quantity: number) => {
    const current = read();
    const next = { ...current.cart };
    const clamped = Math.max(0, Math.min(Math.round(quantity), maxForModel(current.cart, id)));
    if (clamped === 0) delete next[id]; else next[id] = clamped;
    write({ ...current, cart: next });
  };
  const add = (id: ModelId, quantity: number) => setQuantity(id, (read().cart[id] ?? 0) + quantity);
  const placeDemoOrder = (order: Omit<DemoOrder, "id" | "createdOn" | "source" | "status">) => {
    const current = read();
    const id = `DEMO-${String(current.orders.length + 1).padStart(3, "0")}`;
    const today = new Date().toISOString().slice(0, 10);
    write({ cart: {}, orders: [{ ...order, id, createdOn: today, status: "received", source: "session" }, ...current.orders] });
    return id;
  };
  return { cart: state.cart, orders: state.orders, quantity: cartQuantity(state.cart), setQuantity, add, placeDemoOrder };
}
