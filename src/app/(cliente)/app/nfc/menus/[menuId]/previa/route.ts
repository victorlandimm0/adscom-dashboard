import { getOrganizationContext } from "@/lib/organizations/context";
import { isOrganizationId } from "@/lib/organizations/selection";
import { createClient } from "@/lib/supabase/server";
import { previewMenu, readDraftStatus } from "@/lib/nfc/menu-editor";
import { menuCsp, renderMenuPage, unavailableBody, unavailableCsp } from "@/lib/nfc/public-resolver-response";

// Pre-visualizacao AUTENTICADA do rascunho salvo (08D.1). Representacao FIEL do visitante: mesmos filtros do resolver
// (somente botoes visiveis, completos, validos e desbloqueados) e o MESMO renderMenuPage, sem nenhuma marca no HTML.
// Avisos administrativos ficam no editor. Nunca publica nada; nao ha acesso por codigo publico.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const frameSelf = (csp: string) => csp.replace("frame-ancestors 'none'", "frame-ancestors 'self'");
const headers = (csp: string) => ({
  "Content-Type": "text/html; charset=utf-8",
  // Rascunho privado: nunca em cache compartilhado nem indexado.
  "Cache-Control": "private, no-store, max-age=0",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Content-Security-Policy": frameSelf(csp),
});
const unavailable = (status: number) => new Response(unavailableBody, { status, headers: headers(unavailableCsp) });

export async function GET(_request: Request, context: { params: Promise<{ menuId: string }> }) {
  const { menuId } = await context.params;
  if (!isOrganizationId(menuId)) return unavailable(404);
  // Sessao obrigatoria (sem usuario => /login) e empresa ATUAL; vinculo revalidado no banco pela leitura.
  const { loadFailed, currentOrganization } = await getOrganizationContext();
  if (loadFailed || !currentOrganization) return unavailable(404);
  const status = await readDraftStatus(await createClient(), menuId);
  if (status.status !== "OK" || status.value.menu.organizationId !== currentOrganization.id) return unavailable(status.status === "ERROR" ? 503 : 404);
  const menu = previewMenu(status.value.draft);
  // Sem nome ou sem botao utilizavel: o visitante veria exatamente a pagina neutra.
  if (!menu) return unavailable(200);
  return new Response(renderMenuPage(menu), { status: 200, headers: headers(menuCsp) });
}
