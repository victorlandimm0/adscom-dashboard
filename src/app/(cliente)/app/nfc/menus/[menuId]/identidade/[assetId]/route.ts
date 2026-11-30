import { getOrganizationContext } from "@/lib/organizations/context";
import { isOrganizationId } from "@/lib/organizations/selection";
import { createClient } from "@/lib/supabase/server";
import { identityImageHeaders } from "@/lib/nfc/identity-http";
import { readMenuIdentity } from "@/lib/nfc/menu-identity-editor";

// Imagem-mestre da identidade do RASCUNHO para o editor (M2.0). Acesso AUTENTICADO: sessao, empresa atual, menu dela
// e somente ativos referenciados pela identidade atual do rascunho (padrao ou substituicoes por unidade, M2.2).
// Leitura do Storage com o JWT do usuario
// (policy de membro/ADMIN do M1.5); nunca o gravador. Resposta privada e sem cache. Nao e entrega publica (M3).
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const missing = () => new Response(null, { status: 404, headers: { "Cache-Control": "private, no-store, max-age=0" } });

export async function GET(_request: Request, context: { params: Promise<{ menuId: string; assetId: string }> }) {
  const { menuId, assetId } = await context.params;
  if (!isOrganizationId(menuId) || !isOrganizationId(assetId)) return missing();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return missing();
  const { loadFailed, currentOrganization } = await getOrganizationContext();
  if (loadFailed || !currentOrganization) return missing();
  const menu = await supabase.from("nfc_menus").select("id").eq("id", menuId).eq("organization_id", currentOrganization.id).maybeSingle();
  if (menu.error || !menu.data) return missing();
  const identity = await readMenuIdentity(supabase, menuId);
  if (identity.status !== "OK") return missing();
  const referenced = [identity.value.profile?.assetId, identity.value.cover?.assetId,
    ...(identity.value.locations ?? []).flatMap((unit) => [unit.profile.mode === "REPLACE" ? unit.profile.image.assetId : undefined,
      unit.cover.mode === "REPLACE" ? unit.cover.image.assetId : undefined])];
  if (!referenced.includes(assetId)) return missing();
  const asset = await supabase.from("nfc_identity_assets").select("id, organization_id, format")
    .eq("id", assetId).eq("organization_id", currentOrganization.id).maybeSingle();
  if (asset.error || !asset.data) return missing();
  const extension = asset.data.format === "jpeg" ? "jpg" : asset.data.format;
  const file = await supabase.storage.from("nfc-identity-masters").download(`${currentOrganization.id}/${assetId}/master.${extension}`);
  if (file.error || !file.data) return missing();
  return new Response(await file.data.arrayBuffer(), { status: 200, headers: identityImageHeaders(asset.data.format) });
}
