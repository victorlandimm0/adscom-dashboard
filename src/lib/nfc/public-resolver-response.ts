import { createHash } from "node:crypto";
import type { ResolverDecision } from "./public-resolver.ts";

// Respostas publicas do resolver (H3/H4/H5). Nunca definem cookies, nunca repetem o codigo publico,
// o destino em paginas de erro, motivos ou dados internos. GET e HEAD tem o mesmo status e cabecalhos.

const style = "body{margin:0;font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#f8fafc;color:#0f172a}"
  + "main{max-width:32rem;margin:0 auto;padding:4rem 1.25rem}h1{font-size:1.5rem;margin:0 0 .75rem}"
  + "p{margin:0;line-height:1.6;color:#475569}";
const styleHash = createHash("sha256").update(style, "utf8").digest("base64");
// CSP restritiva: nada externo, nenhum script; somente o estilo inline exato (hash).
export const unavailableCsp = `default-src 'none'; style-src 'sha256-${styleHash}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

function page(title: string, message: string): string {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">`
    + `<meta name="robots" content="noindex, nofollow"><title>${title}</title><style>${style}</style></head>`
    + `<body><main><h1>${title}</h1><p>${message}</p></main></body></html>`;
}

// Corpos FIXOS: o 404 e identico para qualquer caso (inexistente, malformado, indisponivel, bloqueado...).
export const unavailableBody = page("Placa indisponível", "Este endereço não está disponível no momento.");
export const temporaryErrorBody = page("Serviço temporariamente indisponível", "Não foi possível concluir o acesso agora. Tente novamente em instantes.");

const baseHeaders = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
} as const;

export function buildResolverResponse(decision: ResolverDecision, method: "GET" | "HEAD"): Response {
  if (decision.kind === "REDIRECT") {
    return new Response(null, { status: 302, headers: { ...baseHeaders, Location: decision.url } });
  }
  const unavailable = decision.kind === "UNAVAILABLE";
  const body = unavailable ? unavailableBody : temporaryErrorBody;
  const headers: Record<string, string> = {
    ...baseHeaders,
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": unavailableCsp,
    "Content-Length": String(Buffer.byteLength(body, "utf8")),
  };
  if (!unavailable) headers["Retry-After"] = "30";
  return new Response(method === "HEAD" ? null : body, { status: unavailable ? 404 : 503, headers });
}
