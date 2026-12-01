import { serveIdentityImage } from "@/lib/nfc/public-identity-image";
import { clientAddress, publicRequestGate, tooManyRequestsResponse } from "@/lib/nfc/public-rate-limit";
import { readIdentityObjectAsReader, resolveIdentityImageFromDatabase } from "@/lib/nfc/public-identity-image-server";

// Imagem publica da identidade do menu (M3.1): /p/{codigo}/imagem/{perfil|capa}-{versao}.webp.
// Sem autenticacao e sem cookies. Autorizacao a CADA pedido pela publicacao vigente da placa (ativa e desbloqueada),
// inclusive para 304; leitura do bucket privado pela identidade leitora; 404/503 neutros. Query string ignorada.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ code: string; file: string }> };
const deps = { resolve: resolveIdentityImageFromDatabase, read: readIdentityObjectAsReader };

async function handle(request: Request, context: Context, method: "GET" | "HEAD"): Promise<Response> {
  const { code, file } = await context.params;
  // Limite de taxa ANTES de qualquer consulta (docs/limitacao-de-taxa.md); 429 sem corpo.
  const client = clientAddress(request.headers);
  const gate = publicRequestGate.check("image", code, client);
  if (!gate.allowed) return tooManyRequestsResponse(method, gate.retryAfter, "image");
  const response = await serveIdentityImage(deps, { code, file, method, ifNoneMatch: request.headers.get("if-none-match") });
  if (response.status === 404) publicRequestGate.recordMiss(client, code);
  return response;
}

export function GET(request: Request, context: Context) {
  return handle(request, context, "GET");
}

export function HEAD(request: Request, context: Context) {
  return handle(request, context, "HEAD");
}
