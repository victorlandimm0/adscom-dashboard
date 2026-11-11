"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin/access";
import { readCompanyName, readMembership, readChannelType, readChannelUrl, readChannelLocation } from "@/lib/admin/validation";
import { isOrganizationId } from "@/lib/organizations/selection";
import { generatePublicCode } from "@/lib/nfc/public-code";
import { activatePlate, isActivatePlateRequest, isActivationSourceStatus, newActivationKey } from "@/lib/nfc/plate-lifecycle";
import { activationReviewSearch, activationStatusFor } from "@/lib/nfc/plate-lifecycle-flow";
import { readBaseRevision } from "@/lib/nfc/plate-configuration-flow";
import { cookies } from "next/headers";
import { blockDestination, blockPlate, isBlockDestinationRequest, isBlockPlateRequest, isUnblockDestinationRequest, isUnblockPlateRequest, isValidBlockReason, normalizeBlockReason, unblockDestination, unblockPlate } from "@/lib/nfc/plate-blocks";
import { blockStatusFor, type AnyPendingBlock } from "@/lib/nfc/plate-blocks-flow";
import { isHttpsDestination } from "@/lib/nfc/plate-configuration";
import { clearedPendingCookieOptions, pendingBlockCookie, pendingCookieOptions, readPendingCookieKey, sealPendingBlockWithinLimit } from "@/lib/nfc/pending-block-cookie";

export async function createOrganization(formData: FormData): Promise<void> {
  const { supabase } = await requireAdmin();
  const name = readCompanyName(formData.get("name"));
  if (!name) redirect("/admin/empresas?status=invalid-name");
  const result = await supabase.from("organizations").insert({ name }).select("id").single();
  if (result.error) redirect("/admin/empresas?status=failed");
  revalidatePath("/admin/empresas");
  revalidatePath("/app", "layout");
  redirect(`/admin/empresas/${result.data.id}?status=created`);
}

export async function linkMember(formData: FormData): Promise<void> {
  const { supabase } = await requireAdmin();
  const membership = readMembership(formData);
  const rawOrganizationId = formData.get("organization_id");
  if (!membership) {
    const path = isOrganizationId(rawOrganizationId) ? `/admin/empresas/${rawOrganizationId}` : "/admin/empresas";
    redirect(`${path}?status=invalid-id`);
  }
  const path = `/admin/empresas/${membership.organizationId}`;
  const organization = await supabase.from("organizations").select("id").eq("id", membership.organizationId).maybeSingle();
  if (organization.error || !organization.data) redirect("/admin/empresas?status=unavailable");
  // A FK valida o usuário Auth; não é preciso expor auth.users ou usar Auth Admin.
  const result = await supabase.from("organization_members").insert({
    organization_id: membership.organizationId, user_id: membership.userId, role: "CLIENTE",
  }).select("user_id").single();
  if (result.error) {
    const status = result.error.code === "23505" ? "duplicate" : result.error.code === "23503" ? "not-found" : "failed";
    redirect(`${path}?status=${status}`);
  }
  revalidatePath(path);
  revalidatePath("/app", "layout");
  redirect(`${path}?status=linked`);
}

export async function removeMember(formData: FormData): Promise<void> {
  const { supabase } = await requireAdmin();
  const membership = readMembership(formData);
  if (!membership) redirect("/admin/empresas?status=invalid-id");
  const path = `/admin/empresas/${membership.organizationId}`;
  if (formData.get("confirmation") !== "confirm") redirect(`${path}?status=confirmation-required`);
  // Filtros da chave composta: não exclui outros vínculos, usuário Auth ou papel global.
  const result = await supabase.from("organization_members").delete()
    .eq("organization_id", membership.organizationId).eq("user_id", membership.userId)
    .eq("role", "CLIENTE").select("user_id");
  if (result.error) redirect(`${path}?status=failed`);
  if (!result.data.length) redirect(`${path}?status=unavailable`);
  revalidatePath(path);
  revalidatePath("/app", "layout");
  redirect(`${path}?status=removed`);
}

export async function createLocation(organizationId: string, formData: FormData): Promise<void> {
  const { supabase } = await requireAdmin();
  if (!isOrganizationId(organizationId)) redirect("/admin/empresas?status=invalid-id");
  const path = `/admin/empresas/${organizationId}`;
  const organization = await supabase.from("organizations").select("id").eq("id", organizationId).maybeSingle();
  if (organization.error || !organization.data) redirect("/admin/empresas?status=unavailable");
  const name = readCompanyName(formData.get("name"));
  if (!name) redirect(`${path}?status=invalid-location-name`);
  // A empresa vem do contexto vinculado à action; campos extras do formulário são ignorados.
  const result = await supabase.from("locations").insert({ organization_id: organization.data.id, name }).select("id").single();
  if (result.error) redirect(`${path}?status=failed`);
  revalidatePath(path);
  redirect(`${path}?status=location-created`);
}

export async function renameLocation(organizationId: string, formData: FormData): Promise<void> {
  const { supabase } = await requireAdmin();
  if (!isOrganizationId(organizationId)) redirect("/admin/empresas?status=invalid-id");
  const path = `/admin/empresas/${organizationId}`;
  const organization = await supabase.from("organizations").select("id").eq("id", organizationId).maybeSingle();
  if (organization.error || !organization.data) redirect("/admin/empresas?status=unavailable");
  const locationId = formData.get("location_id");
  if (!isOrganizationId(locationId)) redirect(`${path}?status=invalid-id`);
  const name = readCompanyName(formData.get("name"));
  if (!name) redirect(`${path}?status=invalid-location-name`);
  // Mesmo ADMIN global precisa respeitar o par empresa/unidade do contexto aberto.
  const result = await supabase.from("locations").update({ name })
    .eq("organization_id", organization.data.id).eq("id", locationId).select("id");
  if (result.error) redirect(`${path}?status=failed`);
  if (!result.data.length) redirect(`${path}?status=unavailable`);
  revalidatePath(path);
  redirect(`${path}?status=location-updated`);
}

async function channelContext(organizationId: string) {
  const { supabase } = await requireAdmin();
  if (!isOrganizationId(organizationId)) redirect("/admin/empresas?status=invalid-id");
  const organization = await supabase.from("organizations").select("id").eq("id", organizationId).maybeSingle();
  if (organization.error || !organization.data) redirect("/admin/empresas?status=unavailable");
  return { supabase, organizationId: organization.data.id, path: `/admin/empresas/${organization.data.id}` };
}

async function channelFields(context: Awaited<ReturnType<typeof channelContext>>, formData: FormData) {
  const { supabase, organizationId, path } = context;
  const url = readChannelUrl(formData.get("url"));
  if (!url) redirect(`${path}?status=invalid-channel-url`);
  const locationId = readChannelLocation(formData.get("location_id"));
  if (locationId === undefined) redirect(`${path}?status=invalid-id`);
  if (locationId !== null) {
    const location = await supabase.from("locations").select("id")
      .eq("id", locationId).eq("organization_id", organizationId).maybeSingle();
    if (location.error || !location.data) redirect(`${path}?status=unavailable`);
  }
  return { url, location_id: locationId };
}

export async function createDigitalChannel(organizationId: string, formData: FormData): Promise<void> {
  const context = await channelContext(organizationId);
  const { supabase, path } = context;
  const type = readChannelType(formData.get("type"));
  if (!type) redirect(`${path}?status=invalid-channel-type`);
  const fields = await channelFields(context, formData);
  const result = await supabase.from("digital_channels")
    .insert({ organization_id: context.organizationId, type, ...fields }).select("id").single();
  if (result.error) redirect(`${path}?status=${result.error.code === "23503" ? "unavailable" : "failed"}`);
  revalidatePath(path);
  redirect(`${path}?status=channel-created`);
}

export async function updateDigitalChannel(organizationId: string, formData: FormData): Promise<void> {
  const context = await channelContext(organizationId);
  const { supabase, path } = context;
  const channelId = formData.get("channel_id");
  if (!isOrganizationId(channelId)) redirect(`${path}?status=invalid-id`);
  const channel = await supabase.from("digital_channels").select("id")
    .eq("id", channelId).eq("organization_id", context.organizationId).maybeSingle();
  if (channel.error || !channel.data) redirect(`${path}?status=unavailable`);
  const fields = await channelFields(context, formData);
  const result = await supabase.from("digital_channels").update(fields)
    .eq("id", channelId).eq("organization_id", context.organizationId).select("id");
  if (result.error) redirect(`${path}?status=${result.error.code === "23503" ? "unavailable" : "failed"}`);
  if (result.data.length !== 1) redirect(`${path}?status=unavailable`);
  revalidatePath(path);
  redirect(`${path}?status=channel-updated`);
}

// Cadastro físico exclusivo do ADMIN (A3): placa nasce PREPARED, sem ativação ou URL pública.
export async function createNfcPlate(organizationId: string, formData: FormData): Promise<void> {
  const { supabase, organizationId: orgId, path } = await channelContext(organizationId);
  const locationId = readChannelLocation(formData.get("location_id"));
  if (locationId === undefined) redirect(`${path}?status=invalid-id`);
  if (locationId !== null) {
    const location = await supabase.from("locations").select("id")
      .eq("id", locationId).eq("organization_id", orgId).maybeSingle();
    if (location.error || !location.data) redirect(`${path}?status=unavailable`);
  }
  // Código gerado só no servidor; colisão (improvável em 128 bits) gera novo código.
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await supabase.from("nfc_plates")
      .insert({ organization_id: orgId, location_id: locationId, public_code: generatePublicCode() })
      .select("id").single();
    if (!result.error) {
      revalidatePath(path);
      redirect(`${path}?status=plate-created`);
    }
    if (result.error.code === "23505" && result.error.message.includes("nfc_plates_public_code_key")) continue;
    redirect(`${path}?status=${result.error.code === "23503" ? "unavailable" : "failed"}`);
  }
  redirect(`${path}?status=failed`);
}

// Ativacao/reativacao (ADMIN_ADSCOM). A placa precisa pertencer a empresa da URL vinculada;
// IDs do formulario nao autorizam. Banco revalida papel, estado e configuracao na transacao.
async function plateForActivation(organizationId: string, rawPlateId: FormDataEntryValue | null) {
  const context = await channelContext(organizationId);
  if (!isOrganizationId(rawPlateId)) redirect(`${context.path}?status=activation-invalid`);
  const plate = await context.supabase.from("nfc_plates").select("id, status, configuration_revision, current_configuration_id")
    .eq("id", rawPlateId).eq("organization_id", context.organizationId).maybeSingle();
  if (plate.error || !plate.data) redirect(`${context.path}?status=unavailable`);
  return { ...context, plate: plate.data };
}

// Passo 1: revisao. NAO altera nada; le estado e revisao da configuracao no servidor.
export async function reviewPlateActivation(organizationId: string, formData: FormData): Promise<void> {
  const { plate, path } = await plateForActivation(organizationId, formData.get("plate_id"));
  if (!isActivationSourceStatus(plate.status)) redirect(`${path}?status=activation-not-eligible`);
  if (plate.current_configuration_id === null) redirect(`${path}?status=activation-precondition`);
  redirect(path + activationReviewSearch({ plateId: plate.id, expectedStatus: plate.status,
    baseConfigurationRevision: plate.configuration_revision, idempotencyKey: newActivationKey() }) + "#activation-review");
}

// Passo 2: confirmacao explicita. Uma chamada, sem retentativa automatica.
export async function confirmPlateActivation(organizationId: string, formData: FormData): Promise<void> {
  const { supabase, plate, path } = await plateForActivation(organizationId, formData.get("plate_id"));
  if (formData.get("confirmation") !== "confirm") redirect(`${path}?status=activation-confirmation-required`);
  const request = { plateId: plate.id, expectedStatus: formData.get("expected_status"),
    baseConfigurationRevision: readBaseRevision(formData.get("base_configuration_revision")) ?? -1,
    idempotencyKey: String(formData.get("idempotency_key") ?? "") };
  if (!isActivatePlateRequest(request)) redirect(`${path}?status=activation-invalid`);
  const result = await activatePlate(supabase, request);
  // Resultado incerto: volta a MESMA revisao (mesma chave). Reenviar so com nova confirmacao;
  // o banco reconhece a chave e nunca cria duas transicoes.
  if (result.status === "UNKNOWN") redirect(path + activationReviewSearch(request, true) + "#activation-review");
  revalidatePath(path);
  revalidatePath("/app/nfc", "layout");
  redirect(`${path}?status=${activationStatusFor(result)}`);
}

// Bloqueio/desbloqueio de SEGURANCA (somente ADMIN_ADSCOM). Formulario unico com confirmacao
// obrigatoria (E12). O motivo nunca vai para a URL nem para mensagens; em resultado UNKNOWN o
// pedido (mesma chave e mesmo motivo normalizado) fica em cookie HttpOnly CIFRADO (AES-256-GCM),
// vinculado ao ADMIN e com validade verificada no servidor. Sem chave valida, nao ha pendencia.
async function plateForBlock(organizationId: string, rawPlateId: FormDataEntryValue | null) {
  const context = await channelContext(organizationId);
  if (!isOrganizationId(rawPlateId)) redirect(`${context.path}?status=block-invalid`);
  const plate = await context.supabase.from("nfc_plates").select("id")
    .eq("id", rawPlateId).eq("organization_id", context.organizationId).maybeSingle();
  if (plate.error || !plate.data) redirect(`${context.path}?status=unavailable`);
  return { ...context, plateId: plate.data.id };
}

async function settleBlock(path: string, anchor: string, pending: AnyPendingBlock, result: Awaited<ReturnType<typeof blockPlate>>) {
  const store = await cookies();
  const target = "target" in pending ? "DESTINATION" : "PLATE";
  if (result.status === "UNKNOWN") {
    const key = readPendingCookieKey();
    const { user } = await requireAdmin();
    // F9: cifra e confere o tamanho REAL do valor. Sem chave valida ou acima do limite, nada e gravado
    // (sem truncar): reconciliacao manual. O banco continua impedindo duplicidade (um bloqueio aberto
    // por alvo; desbloqueio exige o episodio exato).
    const sealed = key ? sealPendingBlockWithinLimit(pending, user.id, Date.now(), key) : null;
    if (sealed) {
      store.set(pendingBlockCookie, sealed, pendingCookieOptions());
      redirect(`${path}?status=block-unknown#${anchor}`);
    }
    store.set(pendingBlockCookie, "", clearedPendingCookieOptions());
    redirect(`${path}?status=block-unknown-manual#${anchor}`);
  }
  // Resultado definitivo: a pendencia (se houver) deixa de ser necessaria.
  store.set(pendingBlockCookie, "", clearedPendingCookieOptions());
  revalidatePath(path);
  redirect(`${path}?status=${blockStatusFor(result, pending.operation, target)}`);
}

function readReason(formData: FormData): string | null {
  const raw = formData.get("reason");
  if (typeof raw !== "string") return null;
  const reason = normalizeBlockReason(raw);
  return isValidBlockReason(reason) ? reason : null;
}

export async function blockPlateAction(organizationId: string, formData: FormData): Promise<void> {
  const { supabase, organizationId: orgId, plateId, path } = await plateForBlock(organizationId, formData.get("plate_id"));
  if (formData.get("confirmation") !== "confirm") redirect(`${path}?status=block-confirmation-required`);
  const reason = readReason(formData);
  if (!reason) redirect(`${path}?status=block-invalid-reason`);
  const request = { plateId, idempotencyKey: String(formData.get("idempotency_key") ?? ""), reason };
  if (!isBlockPlateRequest(request) || !request.idempotencyKey.startsWith("blk-")) redirect(`${path}?status=block-invalid`);
  const result = await blockPlate(supabase, request);
  await settleBlock(path, `plate-security-${plateId}`, { operation: "BLOCK", organizationId: orgId, plateId, expectedBlockId: null,
    idempotencyKey: request.idempotencyKey, reason }, result);
}

export async function unblockPlateAction(organizationId: string, formData: FormData): Promise<void> {
  const { supabase, organizationId: orgId, plateId, path } = await plateForBlock(organizationId, formData.get("plate_id"));
  if (formData.get("confirmation") !== "confirm") redirect(`${path}?status=block-confirmation-required`);
  const reason = readReason(formData);
  if (!reason) redirect(`${path}?status=block-invalid-reason`);
  const request = { plateId, expectedBlockId: String(formData.get("expected_block_id") ?? ""),
    idempotencyKey: String(formData.get("idempotency_key") ?? ""), reason };
  if (!isUnblockPlateRequest(request) || !request.idempotencyKey.startsWith("ubk-")) redirect(`${path}?status=block-invalid`);
  const result = await unblockPlate(supabase, request);
  await settleBlock(path, `plate-security-${plateId}`, { operation: "UNBLOCK", organizationId: orgId, plateId, expectedBlockId: request.expectedBlockId,
    idempotencyKey: request.idempotencyKey, reason }, result);
}

// Descartar a pendencia UNKNOWN (nao altera o banco; apenas deixa de oferecer a reconciliacao).
export async function discardPendingBlock(organizationId: string): Promise<void> {
  const { path } = await channelContext(organizationId);
  (await cookies()).set(pendingBlockCookie, "", clearedPendingCookieOptions());
  redirect(path);
}

// Bloqueio/desbloqueio de DESTINO (incremento 6), somente ADMIN_ADSCOM, na empresa da URL vinculada.
// A URL precisa estar no contrato canonico (mesmo validador do banco); nunca e "corrigida".
export async function blockDestinationAction(organizationId: string, formData: FormData): Promise<void> {
  const { supabase, organizationId: orgId, path } = await channelContext(organizationId);
  if (formData.get("confirmation") !== "confirm") redirect(`${path}?status=block-confirmation-required`);
  const destinationUrl = formData.get("destination_url");
  if (!isHttpsDestination(destinationUrl)) redirect(`${path}?status=destination-block-invalid-url`);
  const reason = readReason(formData);
  if (!reason) redirect(`${path}?status=block-invalid-reason`);
  const request = { organizationId: orgId, destinationUrl, idempotencyKey: String(formData.get("idempotency_key") ?? ""), reason };
  if (!isBlockDestinationRequest(request) || !request.idempotencyKey.startsWith("dbk-")) redirect(`${path}?status=block-invalid`);
  const result = await blockDestination(supabase, request);
  await settleBlock(path, "destination-blocks", { target: "DESTINATION", operation: "BLOCK", organizationId: orgId, destinationUrl,
    expectedBlockId: null, idempotencyKey: request.idempotencyKey, reason }, result);
}

export async function unblockDestinationAction(organizationId: string, formData: FormData): Promise<void> {
  const { supabase, organizationId: orgId, path } = await channelContext(organizationId);
  if (formData.get("confirmation") !== "confirm") redirect(`${path}?status=block-confirmation-required`);
  const reason = readReason(formData);
  if (!reason) redirect(`${path}?status=block-invalid-reason`);
  const request = { organizationId: orgId, expectedBlockId: String(formData.get("expected_block_id") ?? ""),
    idempotencyKey: String(formData.get("idempotency_key") ?? ""), reason };
  if (!isUnblockDestinationRequest(request) || !request.idempotencyKey.startsWith("dub-")) redirect(`${path}?status=block-invalid`);
  const result = await unblockDestination(supabase, request);
  await settleBlock(path, "destination-blocks", { target: "DESTINATION", operation: "UNBLOCK", organizationId: orgId, destinationUrl: null,
    expectedBlockId: request.expectedBlockId, idempotencyKey: request.idempotencyKey, reason }, result);
}
