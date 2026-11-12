// Leitura (somente exibicao) da configuracao VIGENTE das placas, para DIRECT e MENU (08B, N6).
// Usa o cliente da sessao: RLS decide o que o usuario ve. Nao concede nada e nao altera dados.
export type CurrentConfigurationView =
  | { mode: "DIRECT"; destinationUrl: string }
  | { mode: "MENU"; menuId: string; menuName: string | null };

type QueryResult<T> = PromiseLike<{ data: T[] | null; error: unknown }>;
type Filterable<T> = { eq(column: string, value: string): Filterable<T>; in(column: string, values: string[]): QueryResult<T> };
export type ReadClient = {
  from(table: "nfc_plate_configurations"): { select(columns: string): Filterable<ConfigurationRow> };
  from(table: "nfc_menus"): { select(columns: string): Filterable<MenuRow> };
};
type ConfigurationRow = { id: string; mode: string; destination_url: string | null; menu_id: string | null };
type MenuRow = { id: string; display_name: string | null };

// Ate o 08C, MENU e somente administrativo: nao ha pagina publica nem ativacao neste modo.
export const menuNotPublicNote = "Página pública do menu ainda não disponível; a placa não pode ser ativada neste modo por enquanto.";

export function describeConfiguration(view: CurrentConfigurationView): string {
  return view.mode === "DIRECT" ? view.destinationUrl : `Menu Digital — ${view.menuName ?? "sem nome"}`;
}

// Somente configuracoes ATUAIS (ids apontados pelas placas), em lotes para limitar o tamanho da URL.
// undefined = falha de leitura (a tela informa indisponibilidade; nada e inferido).
export async function loadCurrentConfigurations(supabase: unknown, organizationId: string, ids: string[]) {
  const client = supabase as ReadClient;
  const map = new Map<string, CurrentConfigurationView>();
  const menuIds = new Set<string>();
  const rows: ConfigurationRow[] = [];
  for (let index = 0; index < ids.length; index += 100) {
    const result = await client.from("nfc_plate_configurations").select("id, mode, destination_url, menu_id")
      .eq("organization_id", organizationId).in("id", ids.slice(index, index + 100));
    if (result.error || !result.data) return undefined;
    for (const row of result.data) {
      rows.push(row);
      if (row.mode === "MENU" && row.menu_id) menuIds.add(row.menu_id);
    }
  }
  const names = new Map<string, string | null>();
  const pending = [...menuIds];
  for (let index = 0; index < pending.length; index += 100) {
    const result = await client.from("nfc_menus").select("id, display_name")
      .eq("organization_id", organizationId).in("id", pending.slice(index, index + 100));
    if (result.error || !result.data) return undefined;
    for (const row of result.data) names.set(row.id, row.display_name);
  }
  for (const row of rows) {
    if (row.mode === "DIRECT" && row.destination_url) map.set(row.id, { mode: "DIRECT", destinationUrl: row.destination_url });
    else if (row.mode === "MENU" && row.menu_id) map.set(row.id, { mode: "MENU", menuId: row.menu_id, menuName: names.get(row.menu_id) ?? null });
  }
  return map;
}
