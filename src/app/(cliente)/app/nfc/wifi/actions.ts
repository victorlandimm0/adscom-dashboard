"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getOrganizationContext } from "@/lib/organizations/context";
import { isOrganizationId } from "@/lib/organizations/selection";
import { createClient } from "@/lib/supabase/server";
import { publishLocationWifi, saveLocationWifiDraft } from "@/lib/nfc/location-wifi";
import { serverPixKeyring } from "@/lib/nfc/pix-keyring";

// 08F.3: mesmas regras das actions do Pix. Cada action reaplica sessao, vinculo e empresa ATUAL; a unidade precisa ser
// da empresa atual e o banco revalida tudo. SSID e senha voltam SOMENTE pelo estado da action, nunca pela URL ou logs.
async function locationInCurrentOrganization(raw: FormDataEntryValue | null) {
  if (!isOrganizationId(raw)) return null;
  const { loadFailed, currentOrganization } = await getOrganizationContext();
  if (loadFailed || !currentOrganization) return null;
  const supabase = await createClient();
  const result = await supabase.from("locations").select("id").eq("id", raw).eq("organization_id", currentOrganization.id).maybeSingle();
  if (result.error || !result.data) return null;
  return { supabase, organizationId: currentOrganization.id, locationId: result.data.id as string };
}
const revision = (value: FormDataEntryValue | null, min: number) => {
  const parsed = typeof value === "string" && /^[0-9]{1,16}$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(parsed) && parsed >= min ? parsed : null;
};
const text = (value: FormDataEntryValue | null) => (typeof value === "string" ? value : "");

export type WifiFormValues = { security: string; ssid: string; password: string; enabled: boolean };
export type WifiFormState = {
  status: "IDLE" | "SAVED" | "INVALID" | "CONFLICT" | "FORBIDDEN" | "UNAVAILABLE" | "ERROR" | "UNKNOWN";
  field?: string; revision: number; values: WifiFormValues | null;
};

export async function saveWifiDraftAction(previous: WifiFormState, formData: FormData): Promise<WifiFormState> {
  const values: WifiFormValues = { security: text(formData.get("security")), ssid: text(formData.get("ssid")),
    password: text(formData.get("password")), enabled: formData.get("enabled") === "on" };
  const context = await locationInCurrentOrganization(formData.get("location_id"));
  if (!context) return { status: "FORBIDDEN", revision: previous.revision, values };
  const baseRevision = revision(formData.get("base_revision"), 0);
  if (baseRevision === null) return { status: "INVALID", field: "request", revision: previous.revision, values };
  const network = { security: values.security, ssid: values.ssid, password: values.security === "OPEN" ? null : values.password };
  const result = await saveLocationWifiDraft(context.supabase, serverPixKeyring(), { organizationId: context.organizationId,
    locationId: context.locationId, baseRevision, enabled: values.enabled, network });
  if (result.status === "CONFIRMED") {
    revalidatePath("/app/nfc/wifi");
    revalidatePath(`/app/nfc/wifi/${context.locationId}`);
    return { status: "SAVED", revision: result.revision as number, values: null };
  }
  if (result.status === "INVALID") return { status: "INVALID", field: result.field, revision: baseRevision, values };
  if (result.status === "UNAVAILABLE") return { status: "UNAVAILABLE", revision: baseRevision, values };
  if (result.status === "UNKNOWN") return { status: "UNKNOWN", revision: baseRevision, values };
  const status = result.reason === "REVISION_CONFLICT" ? "CONFLICT" : result.reason === "FORBIDDEN" ? "FORBIDDEN" : "ERROR";
  return { status, revision: baseRevision, values };
}

// Publicar: somente com confirmacao explicita e EXATAMENTE as revisoes exibidas na revisao.
export async function publishWifiAction(formData: FormData): Promise<void> {
  const context = await locationInCurrentOrganization(formData.get("location_id"));
  if (!context) redirect("/app/nfc/wifi?status=unavailable");
  const path = `/app/nfc/wifi/${context.locationId}`;
  if (formData.get("confirmation") !== "confirm") redirect(`${path}?status=confirmation-required`);
  const key = text(formData.get("idempotency_key"));
  const result = await publishLocationWifi(context.supabase, { locationId: context.locationId,
    baseDraftRevision: revision(formData.get("base_draft_revision"), 1) ?? -1,
    basePublicationRevision: revision(formData.get("base_publication_revision"), 0) ?? -1, idempotencyKey: key });
  if (result.status === "UNKNOWN") redirect(`${path}?status=publish-unknown&key=${encodeURIComponent(key)}`);
  if (result.status !== "CONFIRMED") {
    const reason = result.status === "ABORTED" ? result.reason : "";
    redirect(`${path}?status=${reason === "REVISION_CONFLICT" ? "publish-conflict" : reason === "FORBIDDEN" ? "unavailable" : "publish-failed"}`);
  }
  revalidatePath("/app/nfc/wifi");
  redirect(`${path}?status=${result.enabled ? "published" : "unpublished"}`);
}
