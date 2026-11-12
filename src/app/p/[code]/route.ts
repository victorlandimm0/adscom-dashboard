import { resolvePublicCode } from "@/lib/nfc/public-resolver";
import { buildResolverResponse } from "@/lib/nfc/public-resolver-response";

// Resolver publico NFC/QR (H1): /p/{codigo}. Sem autenticacao, sem cookies, sem cache.
// O destino vem exclusivamente da configuracao vigente autorizada; query string e ignorada.
// Ponto de extensao (H10): metricas/eventos futuros entram aqui, sem bloquear a resposta.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ code: string }> };

async function handle(context: Context, method: "GET" | "HEAD"): Promise<Response> {
  const { code } = await context.params;
  return buildResolverResponse(await resolvePublicCode(code), method);
}

export function GET(_request: Request, context: Context) {
  return handle(context, "GET");
}

export function HEAD(_request: Request, context: Context) {
  return handle(context, "HEAD");
}
