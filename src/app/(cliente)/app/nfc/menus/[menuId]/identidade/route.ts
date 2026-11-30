import { getOrganizationContext } from "@/lib/organizations/context";
import { isOrganizationId } from "@/lib/organizations/selection";
import { createClient } from "@/lib/supabase/server";
import { identityUploadGate, identityUploadLimits, uploadIdentityImage } from "@/lib/nfc/identity-upload";
import { getServerIdentityWriter, userUploadDeps } from "@/lib/nfc/identity-upload-supabase";
import { isSameOriginRequest, readLimitedMultipart } from "@/lib/nfc/identity-http";
import { locationDraft, readMenuIdentity, saveLocationIdentity, saveMenuIdentity, withImage, withLocationImage } from "@/lib/nfc/menu-identity-editor";

// Upload da foto de perfil ou da capa do Menu Digital (M2.0), por ROTA PROPRIA com teto de corpo proprio:
// o limite global das Server Actions permanece no padrao de 1 MB. Ordem: mesma origem -> sessao -> corpo limitado
// (so usuario autenticado faz o servidor ler o arquivo) -> empresa atual e menu -> revisao da identidade ->
// processamento + gravador + registro (M1.7) -> rascunho da identidade (nfc_save_menu_identity). Publicacao intocada.
// M2.2: com location_id, a imagem vira substituicao da UNIDADE (da empresa atual), conferindo a revisao PROPRIA dela.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Entrada aprovada (5 MiB) + folga para o envelope multipart e os campos pequenos.
const maxBody = identityUploadLimits.PROFILE.maxInputBytes + 64 * 1024;
const noStore = { "Cache-Control": "private, no-store, max-age=0" };
const plain = (status: number) => new Response(null, { status, headers: noStore });
// Volta ao editor com um codigo fixo (nunca texto do pedido) e ancora na area de identidade.
const back = (_request: Request, menuId: string, code: string) =>
  new Response(null, { status: 303, headers: { ...noStore, Location: `/app/nfc/menus/${menuId}?identidade=${code}#identidade` } });
const revisionPattern = /^[0-9]{1,16}$/;

export async function POST(request: Request, context: { params: Promise<{ menuId: string }> }) {
  if (!isSameOriginRequest(request)) return plain(403);
  const { menuId } = await context.params;
  if (!isOrganizationId(menuId)) return plain(404);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response(null, { status: 303, headers: { ...noStore, Location: "/login" } });
  const body = await readLimitedMultipart(request, maxBody);
  if (!body.ok) return body.status === 413 ? back(request, menuId, "arquivo-grande") : plain(body.status);
  const kind = body.form.get("kind");
  const file = body.form.get("file");
  const rawLocation = body.form.get("location_id");
  const locationId = rawLocation === null || rawLocation === "" ? null : rawLocation;
  const base = body.form.get(locationId === null ? "base_revision" : "location_revision");
  if ((kind !== "PROFILE" && kind !== "COVER") || typeof base !== "string" || !revisionPattern.test(base)
    || (locationId !== null && !isOrganizationId(locationId))) return back(request, menuId, "invalido");
  if (!(file instanceof File) || file.size === 0) return back(request, menuId, "sem-arquivo");
  if (file.size > identityUploadLimits[kind].maxInputBytes) return back(request, menuId, "arquivo-grande");
  // Empresa ATUAL e menu dela; o banco revalida o vinculo na leitura da identidade, no registro e no salvamento.
  const { loadFailed, currentOrganization } = await getOrganizationContext();
  if (loadFailed || !currentOrganization) return plain(404);
  const menu = await supabase.from("nfc_menus").select("id").eq("id", menuId).eq("organization_id", currentOrganization.id).maybeSingle();
  if (menu.error || !menu.data) return plain(404);
  // Unidade da empresa ATUAL (RLS do usuario); o banco tambem recusa unidade de outra empresa pela FK composta.
  if (locationId !== null) {
    const location = await supabase.from("locations").select("id").eq("id", locationId).eq("organization_id", currentOrganization.id).maybeSingle();
    if (location.error || !location.data) return plain(404);
  }
  const current = await readMenuIdentity(supabase, menuId);
  if (current.status === "FORBIDDEN") return plain(404);
  if (current.status === "ERROR") return back(request, menuId, "indisponivel");
  // Revisao desatualizada (do padrao ou da unidade): recusa ANTES de processar ou gravar (nada fica no Storage).
  const currentRevision = locationId === null ? current.value.identityRevision : locationDraft(current.value, locationId).revision;
  if (currentRevision !== Number(base)) return back(request, menuId, "conflito");
  const result = await uploadIdentityImage({ gate: identityUploadGate, writer: getServerIdentityWriter, ...userUploadDeps(supabase) },
    { userId: user.id, organizationId: currentOrganization.id, kind, file: new Uint8Array(await file.arrayBuffer()) });
  if (result.status === "REJECTED") {
    const code = ({ FILE_TOO_LARGE: "arquivo-grande", DIMENSIONS_TOO_LARGE: "dimensoes", ANIMATED: "animada", UNSUPPORTED_FORMAT: "formato",
      MALFORMED: "corrompida", DECODE_FAILED: "corrompida", OUTPUT_TOO_LARGE: "arquivo-grande", INVALID_REQUEST: "invalido" } as const)[result.reason];
    return back(request, menuId, code);
  }
  if (result.status === "ABORTED") {
    if (result.reason === "FORBIDDEN") return plain(404);
    return back(request, menuId, result.reason === "BUSY" ? "ocupado" : "indisponivel");
  }
  // A nova imagem entra no rascunho com enquadramento inicial; a outra parte e preservada.
  if (locationId !== null) {
    const unit = await saveLocationIdentity(supabase, { menuId, draft: withLocationImage(locationDraft(current.value, locationId), kind, result.asset.id) });
    if (unit.status === "CONFIRMED") return back(request, menuId, kind === "PROFILE" ? "unidade-foto-salva" : "unidade-capa-salva");
    return unit.reason === "FORBIDDEN" ? plain(404) : back(request, menuId, unit.reason === "CONFLICT" ? "conflito" : "indisponivel");
  }
  const saved = await saveMenuIdentity(supabase, { menuId, baseRevision: current.value.identityRevision,
    identity: withImage(current.value, kind, result.asset.id) });
  // Conflito aqui deixa um ativo registrado sem referencia: segue a limpeza de nao referenciados (M4).
  if (saved.status === "CONFIRMED") return back(request, menuId, kind === "PROFILE" ? "foto-salva" : "capa-salva");
  return saved.reason === "FORBIDDEN" ? plain(404) : back(request, menuId, saved.reason === "CONFLICT" ? "conflito" : "indisponivel");
}
