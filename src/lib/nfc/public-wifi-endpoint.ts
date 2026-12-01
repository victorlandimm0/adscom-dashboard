// 08F.3: POST /p/{codigo}/wifi — entrega, por ACAO EXPLICITA do visitante (abrir o painel), o nome da rede, a senha e a
// matriz do QR Wi-Fi gerada NO SERVIDOR. Mesmas regras do Pix: somente mesma origem (sem CORS), JSON pequeno, limite de
// taxa, versao publicada conferida a cada pedido (publicacao nova => 409), placa bloqueada ou Wi-Fi despublicado => 404
// neutro. Respostas no-store; nada de SSID ou senha em logs.
import { isPublicCode } from "./public-resolver.ts";
import { createRateLimiter } from "./public-pix.ts";
import { clientAddress } from "./public-rate-limit.ts";
import { readBody, sameOrigin } from "./public-pix-endpoint.ts";
import { resolvePublicWifi, type PublicWifi } from "./public-wifi.ts";
import { wifiQrMatrix } from "./wifi.ts";

export type WifiEndpointDeps = { resolve: (code: string) => Promise<PublicWifi | null | "ERROR">; now?: () => number };
const headers = { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'" };
const json = (status: number, body: unknown, extra: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { ...headers, ...extra } });

// Limites por processo, separados dos do Pix: por cliente, por placa e global.
const perClient = createRateLimiter({ capacity: 12, refillPerSecond: 0.5 });
const perPlate = createRateLimiter({ capacity: 60, refillPerSecond: 2 });
const global = createRateLimiter({ capacity: 300, refillPerSecond: 10, maxKeys: 1 });

export async function handleWifiRequest(request: Request, code: string, deps: WifiEndpointDeps = { resolve: (c) => resolvePublicWifi(c) }): Promise<Response> {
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
  if (typeof body !== "object" || body === null || Array.isArray(body) || Object.keys(body).join(",") !== "versao"
    || typeof body.versao !== "string" || !/^[0-9a-f]{16}$/.test(body.versao)) return json(400, { erro: "pedido" });
  const wifi = await deps.resolve(code);
  if (wifi === "ERROR") return json(503, { erro: "temporario" }, { "Retry-After": "5" });
  if (wifi === null) return json(404, { erro: "indisponivel" });
  if (wifi.tag !== body.versao) return json(409, { erro: "atualizado" });
  try {
    const { network } = wifi;
    return json(200, { rede: network.ssid, senha: network.password, perfil: network.security === "OPEN" ? "Aberta" : "Com senha",
      qr: wifiQrMatrix(network) });
  } catch {
    return json(503, { erro: "temporario" });
  }
}
