import type { createClient } from "@/lib/supabase/server";
import { isOrganizationId } from "@/lib/organizations/selection";
import { loadCurrentConfigurations, type CurrentConfigurationView } from "./plate-configuration-view";
import { codeSearchToken, likePattern, PAGE_SIZE, statusFor, type PlateListParams } from "./plate-list-params";

// Lista de placas paginada no servidor (V12, incremento 1). Cliente da sessão: a RLS reaplica o
// vínculo/papel a cada consulta; o filtro de empresa só define o contexto. Nada é carregado além
// da página pedida (25), das contagens (head) e das configurações vigentes dessa página.
// "Sem destino" = current_configuration_id nulo (nenhuma publicação). Bloqueios de segurança
// ficam em tabelas próprias e não são lidos nem exibidos aqui.

type Client = Awaited<ReturnType<typeof createClient>>;
export type PlateRow = { id: string; location_id: string | null; public_code: string; status: string; current_configuration_id: string | null };
export type PlateCounts = { todas: number; ativas: number; preparadas: number; inativas: number; semDestino: number };
export type PlatePage = {
  rows: PlateRow[]; total: number; page: number; pages: number;
  counts: PlateCounts | null; companyTotal: number | null; menusTotal: number | null;
  locations: Map<string, string>; configurations: Map<string, CurrentConfigurationView> | undefined;
};

type Search = { token: string | null; locationIds: string[] } | null;
const MAX_LOCATION_MATCHES = 100;

// Unidades da empresa cujo nome contém a busca (escape de % e _). UUIDs validados antes de entrar no filtro.
async function resolveSearch(supabase: Client, organizationId: string, q: string): Promise<Search | "error" | "none"> {
  if (!q) return null;
  const token = codeSearchToken(q);
  const locations = await supabase.from("locations").select("id").eq("organization_id", organizationId)
    .ilike("name", likePattern(q)).limit(MAX_LOCATION_MATCHES);
  if (locations.error) return "error";
  const locationIds = (locations.data ?? []).map(row => row.id).filter(isOrganizationId);
  if (!token && locationIds.length === 0) return "none";
  return { token, locationIds };
}

type Filters = { status: string | null; semDestino: boolean; search: Search };
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- builder do PostgREST encadeado com filtros opcionais
function applyFilters<Q extends { eq: any; is: any; or: any; ilike: any; in: any }>(query: Q, { status, semDestino, search }: Filters): Q {
  let next = query;
  if (status) next = next.eq("status", status);
  if (semDestino) next = next.is("current_configuration_id", null);
  if (search) {
    const { token, locationIds } = search;
    // token: só [A-Za-z0-9_-] com "_" escapado; ids: UUIDs validados. Nada mais entra na expressão.
    if (token && locationIds.length) next = next.or(`public_code.ilike.*${token}*,location_id.in.(${locationIds.join(",")})`);
    else if (token) next = next.ilike("public_code", `%${token}%`);
    else next = next.in("location_id", locationIds);
  }
  return next;
}

async function count(supabase: Client, organizationId: string, filters: Filters) {
  const query = applyFilters(supabase.from("nfc_plates").select("id", { count: "exact", head: true }).eq("organization_id", organizationId), filters);
  const result = await query;
  return result.error || result.count === null ? null : result.count;
}

export async function loadPlatePage(supabase: Client, organizationId: string, params: PlateListParams): Promise<PlatePage | "error"> {
  const search = await resolveSearch(supabase, organizationId, params.q);
  if (search === "error") return "error";
  const status = statusFor(params.estado);
  const noMatch = search === "none";
  const base = { semDestino: params.semDestino, search: noMatch ? null : search };

  // Contagens (head): por estado com a busca e "sem destino" atuais; "sem destino" com o estado atual.
  // "Todas" é a soma dos três estados (restrição do banco: PREPARED, ACTIVE, INACTIVE).
  const [ativas, preparadas, inativas, semDestino, companyTotal, menus] = await Promise.all([
    noMatch ? 0 : count(supabase, organizationId, { ...base, status: "ACTIVE" }),
    noMatch ? 0 : count(supabase, organizationId, { ...base, status: "PREPARED" }),
    noMatch ? 0 : count(supabase, organizationId, { ...base, status: "INACTIVE" }),
    noMatch ? 0 : count(supabase, organizationId, { status, semDestino: true, search: base.search }),
    // Total da aba: sem busca nem filtros; reaproveita a soma quando não há nenhum filtro.
    params.q || params.semDestino ? count(supabase, organizationId, { status: null, semDestino: false, search: null }) : Promise.resolve(undefined),
    supabase.from("nfc_menus").select("id", { count: "exact", head: true }).eq("organization_id", organizationId),
  ]);
  const counts = ativas === null || preparadas === null || inativas === null || semDestino === null ? null
    : { todas: ativas + preparadas + inativas, ativas, preparadas, inativas, semDestino };
  const total = counts ? (status === "ACTIVE" ? ativas! : status === "PREPARED" ? preparadas! : status === "INACTIVE" ? inativas! : counts.todas) : null;

  const empty = { rows: [], total: 0, page: 1, pages: 1, counts, locations: new Map<string, string>(), configurations: new Map<string, CurrentConfigurationView>(),
    companyTotal: companyTotal === undefined ? counts?.todas ?? null : companyTotal, menusTotal: menus.error ? null : menus.count };
  if (noMatch) return empty;

  // Página pedida; se não existir mais (registros removidos entre cliques), mostra a última válida.
  const fetchPage = (page: number) => applyFilters(supabase.from("nfc_plates")
    .select("id, location_id, public_code, status, current_configuration_id", { count: "exact" })
    .eq("organization_id", organizationId), { status, semDestino: params.semDestino, search })
    .order("created_at").order("id").range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  // O PostgREST recusa um intervalo além do fim (416/PGRST103): limita antes pelo total já contado
  // e, sem contagem, recomeça da página 1 para obter o total.
  let page = total === null ? params.pagina : Math.min(params.pagina, Math.max(1, Math.ceil(total / PAGE_SIZE)));
  let result = await fetchPage(page);
  if (result.error && page > 1 && result.error.code === "PGRST103") {
    page = 1;
    result = await fetchPage(page);
  }
  if (result.error) return "error";
  const filteredTotal = result.count ?? total ?? 0;
  const pages = Math.max(1, Math.ceil(filteredTotal / PAGE_SIZE));
  if (page > pages) {
    page = pages;
    result = await fetchPage(page);
    if (result.error) return "error";
  }
  const rows = (result.data ?? []) as PlateRow[];
  if (rows.length === 0) return { ...empty, total: filteredTotal, page, pages };

  const locationIds = [...new Set(rows.flatMap(row => row.location_id ? [row.location_id] : []))];
  const configurationIds = rows.flatMap(row => row.current_configuration_id ? [row.current_configuration_id] : []);
  const [locations, configurations] = await Promise.all([
    locationIds.length ? supabase.from("locations").select("id, name").eq("organization_id", organizationId).in("id", locationIds) : Promise.resolve({ data: [], error: null }),
    configurationIds.length ? loadCurrentConfigurations(supabase, organizationId, configurationIds) : Promise.resolve(new Map<string, CurrentConfigurationView>()),
  ]);
  return {
    ...empty, rows, total: filteredTotal, page, pages, configurations,
    locations: new Map((locations.error ? [] : (locations.data ?? []) as { id: string; name: string }[]).map(row => [row.id, row.name])),
  };
}
