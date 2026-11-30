import { completeList } from "@/lib/admin/complete-list";
import { loadCurrentConfigurations } from "@/lib/nfc/plate-configuration-view";
import { createClient } from "@/lib/supabase/server";
import { buildOverview, type Overview, type OverviewMenu, type OverviewPlate } from "./overview";

// Leituras da Visão geral, compartilhadas com Métricas do NFC (Ecossistema, Etapa 3). Cliente da sessão:
// o filtro define o contexto e a RLS reaplica vínculo/papel a cada consulta. Movida sem alteração de
// app/(cliente)/app/page.tsx.
export async function loadOverview(organizationId: string): Promise<Overview> {
  const supabase = await createClient();
  // O filtro define o contexto; a RLS reaplica vínculo/papel atual a cada consulta.
  const [menus, plates] = await Promise.all([
    completeList((from, to) => supabase.from("nfc_menus").select("id, draft_revision, current_publication_id", { count: "exact" })
      .eq("organization_id", organizationId).order("created_at").order("id").range(from, to)),
    completeList((from, to) => supabase.from("nfc_plates").select("id, status, current_configuration_id", { count: "exact" })
      .eq("organization_id", organizationId).order("created_at").order("id").range(from, to)),
  ]);

  let menuInput: OverviewMenu[] | null = null;
  if (!menus.error) {
    const publicationIds = menus.data.flatMap(menu => menu.current_publication_id ? [menu.current_publication_id] : []);
    const publications = publicationIds.length
      ? await supabase.from("nfc_menu_publications").select("id, draft_revision").eq("organization_id", organizationId).in("id", publicationIds)
      : { data: [] as { id: string; draft_revision: number }[], error: null };
    if (!publications.error && publications.data) {
      const published = new Map(publications.data.map(publication => [publication.id, publication.draft_revision]));
      // Publicação vigente que não pôde ser lida não é tratada como "nunca publicado": a leitura falhou.
      if (publicationIds.every(id => published.has(id))) {
        menuInput = menus.data.map(menu => ({ id: menu.id, draftRevision: menu.draft_revision,
          publishedDraftRevision: menu.current_publication_id ? published.get(menu.current_publication_id) ?? null : null }));
      }
    }
  }

  let plateInput: OverviewPlate[] | null = null;
  if (!plates.error) {
    const configurationIds = plates.data.flatMap(plate => plate.current_configuration_id ? [plate.current_configuration_id] : []);
    const configurations = configurationIds.length ? await loadCurrentConfigurations(supabase, organizationId, configurationIds) : new Map();
    plateInput = plates.data.map(plate => ({
      status: plate.status,
      destination: !plate.current_configuration_id ? null
        : configurations?.get(plate.current_configuration_id)?.mode ?? "UNKNOWN",
    }));
  }
  return buildOverview({ menus: menuInput, plates: plateInput });
}
