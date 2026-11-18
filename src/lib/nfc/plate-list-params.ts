// Parâmetros da lista de placas (V12, incremento 1). Tudo vem da URL e é tratado como entrada não
// confiável: valores desconhecidos voltam ao padrão. "status" fica reservado ao feedback das telas.

export const PAGE_SIZE = 25;
export const MAX_QUERY = 64;

export type PlateStateFilter = "todas" | "ativas" | "preparadas" | "inativas";
export type PlateListParams = { estado: PlateStateFilter; semDestino: boolean; q: string; pagina: number };

const states: Record<PlateStateFilter, "ACTIVE" | "PREPARED" | "INACTIVE" | null> = {
  todas: null, ativas: "ACTIVE", preparadas: "PREPARED", inativas: "INACTIVE",
};
const defaults: PlateListParams = { estado: "todas", semDestino: false, q: "", pagina: 1 };

type Search = Record<string, string | string[] | undefined>;
const single = (value: string | string[] | undefined) => typeof value === "string" ? value : undefined;

export function parsePlateListParams(search: Search): PlateListParams {
  const estado = single(search.estado);
  const pagina = single(search.pagina);
  const page = pagina && /^[1-9]\d{0,5}$/.test(pagina) ? Number(pagina) : 1;
  return {
    estado: estado && Object.hasOwn(states, estado) ? estado as PlateStateFilter : "todas",
    semDestino: single(search.destino) === "sem",
    q: (single(search.q) ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_QUERY),
    pagina: page,
  };
}

export function statusFor(estado: PlateStateFilter) {
  return states[estado];
}

// Mudar filtro ou busca volta à página 1; só a paginação preserva "pagina".
export function plateListHref(change: Partial<PlateListParams>, base: PlateListParams = defaults): string {
  const next = { ...base, ...change, pagina: change.pagina ?? 1 };
  const query = new URLSearchParams();
  if (next.estado !== "todas") query.set("estado", next.estado);
  if (next.semDestino) query.set("destino", "sem");
  if (next.q) query.set("q", next.q);
  if (next.pagina > 1) query.set("pagina", String(next.pagina));
  const text = query.toString();
  return text ? `/app/nfc?${text}` : "/app/nfc";
}

// Código público: só caracteres Base64URL; "_" é curinga no LIKE e precisa de escape.
// Qualquer outro caractere significa que a busca não é por código (vale só a unidade).
export function codeSearchToken(q: string): string | null {
  return /^[A-Za-z0-9_-]+$/.test(q) ? q.replaceAll("_", "\\_") : null;
}

// Padrão "contém" para ILIKE com escape de \, % e _.
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, character => `\\${character}`)}%`;
}
