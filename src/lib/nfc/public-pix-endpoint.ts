// 08F.2: POST /p/{codigo}/pix — gera, NO SERVIDOR, o BR Code estatico (valor opcional do visitante) e a matriz do QR da
// MESMA geracao. Leitura sem efeitos: nada e gravado. Regras: somente mesma origem (sem CORS), JSON pequeno, limite de
// taxa, versao publicada conferida a cada pedido (publicacao nova => 409, o painel pede recarga), placa bloqueada ou
// Pix despublicado => 404 neutro. Respostas no-store; nada de chave, valor ou payload em logs.
import { isPublicCode } from "./public-resolver.ts";
import { clientAddress } from "./public-rate-limit.ts";
import { buildPixCharge, createRateLimiter, resolvePublicPix, type PublicPix } from "./public-pix.ts";
import { PixValidationError } from "./pix.ts";

export type PixEndpointDeps = { resolve: (code: string) => Promise<PublicPix | null | "ERROR">; now?: () => number };
const maxBody = 256;
const headers = { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'" };
const json = (status: number, body: unknown, extra: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { ...headers, ...extra } });

// Limites por processo: por cliente (endereco informado pelo proxy, quando houver), por placa e global.
const perClient = createRateLimiter({ capacity: 12, refillPerSecond: 0.5 });
const perPlate = createRateLimiter({ capacity: 60, refillPerSecond: 2 });
const global = createRateLimiter({ capacity: 300, refillPerSecond: 10, maxKeys: 1 });

// 08F.3: compartilhado com o endpoint do Wi-Fi (mesmas regras de origem e de corpo).
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  let parsed: URL;
  try { parsed = new URL(origin); } catch { return false; }
  if (parsed.host !== host) return false;
  const site = request.headers.get("sec-fetch-site");
  return site === null || site === "same-origin";
}

export async function readBody(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(declared) || declared > maxBody) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBody) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function handlePixRequest(request: Request, code: string, deps: PixEndpointDeps = { resolve: (c) => resolvePublicPix(c) }): Promise<Response> {
  const now = deps.now?.() ?? Date.now();
  if (!isPublicCode(code)) return json(404, { erro: "indisponivel" });
  if (!sameOrigin(request)) return json(403, { erro: "origem" });
  if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers.get("content-type") ?? "")) return json(415, { erro: "tipo" });
  // Endereco do cliente so com proxy confiavel (NFC_TRUST_FORWARDED_FOR=1; ver public-rate-limit.ts). Sem ele nao ha
  // limite por cliente (valem placa e global), em vez de um balde unico dividido por todos os visitantes. Ordem: o mais
  // especifico primeiro, para um cliente que inunda nao gastar as fichas globais.
  const client = clientAddress(request.headers);
  const checks: Array<[ReturnType<typeof createRateLimiter>, string]> = [];
  if (client) checks.push([perClient, client]);
  checks.push([perPlate, code], [global, "*"]);
  for (const [limiter, key] of checks) {
    const verdict = limiter(key, now);
    if (!verdict.allowed) return json(429, { erro: "limite" }, { "Retry-After": String(verdict.retryAfter) });
  }
  const raw = await readBody(request);
  if (raw === null) return json(413, { erro: "tamanho" });
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw); } catch { return json(400, { erro: "pedido" }); }
  if (typeof body !== "object" || body === null || Array.isArray(body) || Object.keys(body).sort().join(",") !== "valor,versao"
    || typeof body.valor !== "string" || typeof body.versao !== "string" || !/^[0-9a-f]{16}$/.test(body.versao)) return json(400, { erro: "pedido" });
  const pix = await deps.resolve(code);
  if (pix === "ERROR") return json(503, { erro: "temporario" }, { "Retry-After": "5" });
  if (pix === null) return json(404, { erro: "indisponivel" });
  if (pix.tag !== body.versao) return json(409, { erro: "atualizado" });
  try {
    const charge = buildPixCharge(pix.recipient, body.valor);
    return json(200, { payload: charge.payload, qr: charge.qr, valor: charge.amountLabel });
  } catch (error) {
    if (error instanceof PixValidationError && error.field === "amount") return json(422, { erro: "valor" });
    return json(503, { erro: "temporario" });
  }
}
