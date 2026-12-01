import { resolvePublicCode } from "@/lib/nfc/public-resolver";
import { clientAddress, publicRequestGate, tooManyRequestsResponse } from "@/lib/nfc/public-rate-limit";
import { buildResolverResponse } from "@/lib/nfc/public-resolver-response";
import { pixPanel, resolvePublicPix } from "@/lib/nfc/public-pix";
import { resolvePublicWifi, wifiPanel } from "@/lib/nfc/public-wifi";

// Resolver publico NFC/QR (H1): /p/{codigo}. Sem autenticacao, sem cookies, sem cache.
// O destino vem exclusivamente da configuracao vigente autorizada; query string e ignorada.
// Ponto de extensao (H10): metricas/eventos futuros entram aqui, sem bloquear a resposta.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ code: string }> };

async function handle(request: Request, context: Context, method: "GET" | "HEAD"): Promise<Response> {
  const { code } = await context.params;
  // Limite de taxa ANTES de qualquer consulta ao banco (docs/limitacao-de-taxa.md). 429 neutro, sem cache.
  const client = clientAddress(request.headers);
  const gate = publicRequestGate.check("page", code, client);
  if (!gate.allowed) return tooManyRequestsResponse(method, gate.retryAfter);
  // O codigo so e repassado para montar as URLs das imagens da propria placa (identidade da publicacao vigente).
  const decision = await resolvePublicCode(code);
  // Varredura de codigos: so conta codigo inexistente/indisponivel (distintos), nunca uma visita normal.
  if (decision.kind === "UNAVAILABLE") publicRequestGate.recordMiss(client, code);
  // 08F.2: Pix somente da versao VIGENTE publicada da unidade da placa; falha temporaria => pagina sem o Pix.
  // Etapa 4: a cor do menu vem CONGELADA na publicacao vigente (decision.menu.accent); nada e recalculado aqui.
  // 08F.3: Wi-Fi idem, mas so a ESTRUTURA do painel vai no HTML (rede e senha saem pelo POST /p/{codigo}/wifi).
  const [pix, wifi] = decision.kind === "MENU" ? await Promise.all([resolvePublicPix(code), resolvePublicWifi(code)]) : [null, null];
  const extras = [...(pix && pix !== "ERROR" ? [pixPanel(code, pix)] : []), ...(wifi && wifi !== "ERROR" ? [wifiPanel(code, wifi)] : [])];
  return buildResolverResponse(decision, method, code, extras);
}

export function GET(request: Request, context: Context) {
  return handle(request, context, "GET");
}

export function HEAD(request: Request, context: Context) {
  return handle(request, context, "HEAD");
}
