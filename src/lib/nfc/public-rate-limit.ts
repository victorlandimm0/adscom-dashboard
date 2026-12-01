// Limite de taxa das rotas PUBLICAS do NFC (pagina /p/{codigo} e imagens). Defesa em profundidade, por processo:
// o controle global e autoritativo fica na borda (firewall da hospedagem; ver docs/limitacao-de-taxa.md).
//
// Principios (docs/nfc-arquitetura.md):
// - antes do acesso caro: a checagem roda ANTES de qualquer consulta ao banco;
// - sem persistencia de IP: enderecos so existem como chaves em memoria, limitadas e descartadas ao reiniciar;
// - sem confiar em cabecalhos encaminhados fora de proxy confiavel: o endereco do cliente so e lido com
//   NFC_TRUST_FORWARDED_FOR=1 (e NFC_TRUSTED_PROXY_HOPS, padrao 1); sem isso o limite por cliente fica DESLIGADO
//   (nunca um balde unico compartilhado por todos), e valem o limite por placa e o global.
//
// Cuidado de desenho: visitantes de um estabelecimento chegam pelo mesmo IP (Wi-Fi do local). Por isso o limite por
// cliente e folgado e a protecao contra varredura de codigos conta CODIGOS DISTINTOS inexistentes, nao requisicoes.
import { createRateLimiter } from "./rate-limiter.ts";

export type PublicLimitKind = "page" | "image";
export type PublicLimitScope = "scan" | "client" | "plate" | "global";
export type PublicLimitVerdict = { allowed: true } | { allowed: false; retryAfter: number; scope: PublicLimitScope };

type Bucket = { capacity: number; refillPerSecond: number };
export type PublicLimitConfig = {
  page: { client: Bucket; plate: Bucket; global: Bucket };
  image: { client: Bucket; plate: Bucket; global: Bucket };
  scan: { maxDistinct: number; windowMs: number; maxClients: number };
};

export const defaultPublicLimits: PublicLimitConfig = {
  // Pagina: ate 3 consultas ao banco por visita; papel do resolvedor com CONNECTION LIMIT 5.
  page: { client: { capacity: 120, refillPerSecond: 4 }, plate: { capacity: 120, refillPerSecond: 6 }, global: { capacity: 400, refillPerSecond: 60 } },
  // Imagem: ate 2 por visita, mais revalidacoes condicionais (304) que tambem consultam o banco.
  image: { client: { capacity: 240, refillPerSecond: 8 }, plate: { capacity: 360, refillPerSecond: 20 }, global: { capacity: 800, refillPerSecond: 120 } },
  // Varredura: mais de 20 codigos DISTINTOS inexistentes numa janela de 10 minutos bloqueiam o cliente ate a janela acabar.
  scan: { maxDistinct: 20, windowMs: 10 * 60_000, maxClients: 5_000 },
};

const codeKeyLength = 64;

// Endereco do cliente a partir do cabecalho do proxy confiavel; IPv6 agrupado por /64. null = nao confiavel/ausente.
export function clientAddress(headers: Pick<Headers, "get">, env: Record<string, string | undefined> = process.env): string | null {
  if (env.NFC_TRUST_FORWARDED_FOR !== "1") return null;
  const raw = headers.get("x-forwarded-for");
  if (!raw || raw.length > 512) return null;
  const hops = Math.max(1, Math.min(8, Number.parseInt(env.NFC_TRUSTED_PROXY_HOPS ?? "1", 10) || 1));
  const parts = raw.split(",").map(part => part.trim());
  // Cada proxy confiavel acrescenta o endereco de quem conectou nele: o do cliente e o hops-esimo a partir do fim.
  const candidate = parts.length >= hops ? parts[parts.length - hops] : undefined;
  return candidate ? normalizeAddress(candidate) : null;
}

function normalizeAddress(value: string): string | null {
  const text = value.replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (v4) return v4.slice(1).every(octet => Number(octet) <= 255) ? text : null;
  if (!text.includes(":") || text.length > 45) return null;
  // IPv4 embutido (::ffff:1.2.3.4): usar o IPv4.
  const mapped = /^(?:0{0,4}:){0,5}(?:ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (mapped) return normalizeAddress(mapped[1]);
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return null;
  const groups = halves.length === 1 ? head : [...head, ...Array<string>(missing).fill("0"), ...tail];
  if (groups.length !== 8 || !groups.every(group => /^[0-9a-f]{1,4}$/.test(group))) return null;
  return `v6:${groups.slice(0, 4).map(group => group.replace(/^0+(?=.)/, "")).join(":")}`;
}

// Codigos DISTINTOS inexistentes por cliente. Repetir o mesmo codigo morto (placa desativada no balcao) nao conta.
export function createScanGuard(options: PublicLimitConfig["scan"]) {
  const clients = new Map<string, { codes: Set<string>; resetAt: number }>();
  const fresh = (now: number) => ({ codes: new Set<string>(), resetAt: now + options.windowMs });
  return {
    isBlocked(client: string, now: number): { blocked: boolean; retryAfter: number } {
      const entry = clients.get(client);
      if (!entry || now >= entry.resetAt || entry.codes.size < options.maxDistinct) return { blocked: false, retryAfter: 0 };
      return { blocked: true, retryAfter: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
    },
    record(client: string, code: string, now: number): void {
      let entry = clients.get(client);
      if (!entry || now >= entry.resetAt) {
        if (!entry && clients.size >= options.maxClients) clients.delete(clients.keys().next().value as string);
        entry = fresh(now);
        clients.set(client, entry);
      }
      if (entry.codes.size < options.maxDistinct) entry.codes.add(code.slice(0, codeKeyLength));
    },
  };
}

export function createPublicRequestGate(config: PublicLimitConfig = defaultPublicLimits) {
  const build = (set: PublicLimitConfig["page"]) => ({
    client: createRateLimiter(set.client),
    plate: createRateLimiter(set.plate),
    global: createRateLimiter({ ...set.global, maxKeys: 1 }),
  });
  const limiters = { page: build(config.page), image: build(config.image) };
  const scan = createScanGuard(config.scan);
  return {
    // Ordem: varredura, cliente, placa, global. O mais especifico responde primeiro, para um cliente que inunda
    // nao gastar as fichas globais (e nao derrubar os demais).
    check(kind: PublicLimitKind, code: string, client: string | null, now: number = Date.now()): PublicLimitVerdict {
      if (client) {
        const blocked = scan.isBlocked(client, now);
        if (blocked.blocked) return { allowed: false, retryAfter: blocked.retryAfter, scope: "scan" };
        const verdict = limiters[kind].client(client, now);
        if (!verdict.allowed) return { allowed: false, retryAfter: verdict.retryAfter, scope: "client" };
      }
      const plate = limiters[kind].plate(code.slice(0, codeKeyLength), now);
      if (!plate.allowed) return { allowed: false, retryAfter: plate.retryAfter, scope: "plate" };
      const global = limiters[kind].global("*", now);
      if (!global.allowed) return { allowed: false, retryAfter: global.retryAfter, scope: "global" };
      return { allowed: true };
    },
    recordMiss(client: string | null, code: string, now: number = Date.now()): void {
      if (client) scan.record(client, code, now);
    },
  };
}

export const publicRequestGate = createPublicRequestGate();

const tooManyBody = '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
  + "<title>Muitas tentativas</title></head><body style=\"font:16px/1.5 system-ui,sans-serif;margin:2rem;color:#14161c\">"
  + "<h1 style=\"font-size:1.25rem\">Muitas tentativas</h1><p>Aguarde alguns instantes e tente de novo.</p></body></html>";

// 429 neutro: sem detalhes sobre qual limite foi atingido; sem cache; sem cookies.
export function tooManyRequestsResponse(method: "GET" | "HEAD", retryAfter: number, kind: PublicLimitKind = "page"): Response {
  const common = { "Cache-Control": "no-store", "Retry-After": String(Math.max(1, Math.ceil(retryAfter))), "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" };
  if (kind === "image") return new Response(null, { status: 429, headers: common });
  return new Response(method === "HEAD" ? null : tooManyBody, { status: 429, headers: {
    ...common,
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    "Content-Length": String(Buffer.byteLength(tooManyBody, "utf8")),
  } });
}
