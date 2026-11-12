"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getOrganizationContext } from "@/lib/organizations/context";
import { isOrganizationId } from "@/lib/organizations/selection";
import { createClient } from "@/lib/supabase/server";
import { configurePlateDirect, isConfigurePlateDirectRequest, isHttpsDestination, newIdempotencyKey } from "@/lib/nfc/plate-configuration";
import { canConfigurePlate, configurationStatusFor, readBaseRevision, reviewSearch } from "@/lib/nfc/plate-configuration-flow";
import { configurePlateMenu, isConfigurePlateMenuRequest, newPlateMenuIdempotencyKey } from "@/lib/nfc/plate-menu-configuration";
import { menuReviewSearch, plateMenuStatusFor } from "@/lib/nfc/plate-menu-flow";

// Cada action reaplica sessao, papel, vinculo e empresa atual (o layout nao e barreira).
// A placa precisa pertencer a empresa ATUAL do contexto; IDs do formulario nao autorizam.
async function plateInCurrentOrganization(rawPlateId: FormDataEntryValue | null) {
  if (!isOrganizationId(rawPlateId)) redirect("/app/nfc?status=unavailable");
  const { isAdmin, loadFailed, currentOrganization } = await getOrganizationContext();
  if (loadFailed || !currentOrganization) redirect("/app/nfc?status=unavailable");
  const supabase = await createClient();
  const result = await supabase.from("nfc_plates").select("id, status, configuration_revision")
    .eq("id", rawPlateId).eq("organization_id", currentOrganization.id).maybeSingle();
  if (result.error || !result.data) redirect("/app/nfc?status=unavailable");
  return { supabase, isAdmin, organizationId: currentOrganization.id, plate: result.data, path: `/app/nfc/${result.data.id}` };
}

// Passo 1: valida o novo destino e leva a pre-visualizacao. NAO publica nada.
// A base de revisao e lida agora no servidor; a chave identifica esta intencao.
export async function reviewPlateDestination(formData: FormData): Promise<void> {
  const { isAdmin, plate, path } = await plateInCurrentOrganization(formData.get("plate_id"));
  if (!canConfigurePlate({ isAdmin, status: plate.status })) redirect(`${path}?status=not-allowed`);
  const destinationUrl = formData.get("destination_url");
  if (!isHttpsDestination(destinationUrl)) {
    // Devolve o texto digitado ao campo (somente exibicao; nunca e publicado daqui).
    const raw = formData.get("destination_url");
    const typed = typeof raw === "string" ? `&destination=${encodeURIComponent(raw.slice(0, 2048))}` : "";
    redirect(`${path}?status=invalid-destination${typed}`);
  }
  redirect(path + reviewSearch({ destinationUrl, baseRevision: plate.configuration_revision, idempotencyKey: newIdempotencyKey() }));
}

// Passo 2: publicacao somente com confirmacao explicita. Uma chamada, sem retry automatico.
export async function publishPlateDestination(formData: FormData): Promise<void> {
  const { supabase, isAdmin, plate, path } = await plateInCurrentOrganization(formData.get("plate_id"));
  if (formData.get("confirmation") !== "confirm") redirect(`${path}?status=confirmation-required`);
  if (!canConfigurePlate({ isAdmin, status: plate.status })) redirect(`${path}?status=not-allowed`);
  const baseRevision = readBaseRevision(formData.get("base_revision"));
  const request = { plateId: plate.id, baseRevision: baseRevision ?? -1,
    idempotencyKey: String(formData.get("idempotency_key") ?? ""), destinationUrl: String(formData.get("destination_url") ?? "") };
  if (!isConfigurePlateDirectRequest(request)) redirect(`${path}?status=invalid-destination`);
  const result = await configurePlateDirect(supabase, request);
  // Resultado incerto: volta a MESMA revisao (mesma chave). Reenviar so com nova confirmacao
  // do usuario; o banco reconhece a chave e nunca cria duas publicacoes.
  if (result.status === "UNKNOWN") redirect(path + reviewSearch(request, true));
  revalidatePath(path);
  revalidatePath("/app/nfc");
  redirect(`${path}?status=${configurationStatusFor(result)}`);
}

// 08D.2 — Menu Digital na placa. Passo 1: escolhe um menu PUBLICADO da empresa atual e leva a revisao. NAO altera nada.
// A leitura aqui so orienta a tela; a RPC nfc_configure_plate_menu reaplica papel, empresa, publicacao e disponibilidade.
export async function reviewPlateMenu(formData: FormData): Promise<void> {
  const { supabase, isAdmin, organizationId, plate, path } = await plateInCurrentOrganization(formData.get("plate_id"));
  if (!canConfigurePlate({ isAdmin, status: plate.status })) redirect(`${path}?status=menu-not-allowed`);
  const menuId = formData.get("menu_id");
  if (!isOrganizationId(menuId)) redirect(`${path}?status=menu-invalid`);
  const menu = await supabase.from("nfc_menus").select("id, current_publication_id")
    .eq("id", menuId).eq("organization_id", organizationId).maybeSingle();
  if (menu.error) redirect(`${path}?status=menu-failed`);
  if (!menu.data?.current_publication_id) redirect(`${path}?status=menu-unavailable`);
  redirect(path + menuReviewSearch({ menuId: menu.data.id, baseRevision: plate.configuration_revision, idempotencyKey: newPlateMenuIdempotencyKey() }));
}

// Passo 2: associacao somente com confirmacao explicita (caixa marcada). Uma chamada, sem retry automatico.
export async function confirmPlateMenu(formData: FormData): Promise<void> {
  const { supabase, isAdmin, plate, path } = await plateInCurrentOrganization(formData.get("plate_id"));
  const baseRevision = readBaseRevision(formData.get("base_revision"));
  const request = { plateId: plate.id, baseRevision: baseRevision ?? -1,
    menuId: String(formData.get("menu_id") ?? ""), idempotencyKey: String(formData.get("idempotency_key") ?? "") };
  const validRequest = isConfigurePlateMenuRequest(request) && request.idempotencyKey.startsWith("plate-menu-");
  if (formData.get("confirmation") !== "confirm") {
    // Sem a caixa marcada: volta a MESMA revisao (mesma chave), sem chamar a RPC.
    redirect(validRequest ? `${path}${menuReviewSearch(request)}&status=menu-confirmation-required` : `${path}?status=menu-confirmation-required`);
  }
  if (!canConfigurePlate({ isAdmin, status: plate.status })) redirect(`${path}?status=menu-not-allowed`);
  if (!validRequest) redirect(`${path}?status=menu-invalid`);
  const result = await configurePlateMenu(supabase, request);
  // Resultado incerto: volta a MESMA revisao (mesma chave); o banco reconhece a chave e nunca duplica.
  if (result.status === "UNKNOWN") redirect(path + menuReviewSearch(request, true));
  revalidatePath(path);
  revalidatePath("/app/nfc");
  revalidatePath("/app/nfc/menus");
  redirect(`${path}?status=${plateMenuStatusFor(result)}`);
}
