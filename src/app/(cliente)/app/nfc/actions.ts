"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getOrganizationContext } from "@/lib/organizations/context";
import { isOrganizationId } from "@/lib/organizations/selection";
import { createClient } from "@/lib/supabase/server";
import { configurePlateDirect, isConfigurePlateDirectRequest, isHttpsDestination, newIdempotencyKey } from "@/lib/nfc/plate-configuration";
import { canConfigurePlate, configurationStatusFor, readBaseRevision, reviewSearch } from "@/lib/nfc/plate-configuration-flow";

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
  return { supabase, isAdmin, plate: result.data, path: `/app/nfc/${result.data.id}` };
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
