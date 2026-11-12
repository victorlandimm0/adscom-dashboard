import { createHash } from "node:crypto";
import type { PublicMenu, PublicMenuButton, ResolverDecision } from "./public-resolver.ts";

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

// ===== Pagina do Menu Digital Inteligente (08C) =====
// Layout padronizado ADSCOM (Q4): identidade neutra (sem logo ate o 08E: inicial do nome em circulo, C5), nome,
// descricao, botoes arredondados com icone/titulo/seta e rodape obrigatorio. Tema fixado pela PUBLICACAO.
// Sem JavaScript; CSS unico e fixo (hash na CSP); icones SVG ADSCOM embutidos (C12), sem recursos externos.
const menuStyle = "*{box-sizing:border-box}"
  + "body{margin:0;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;line-height:1.5;min-height:100vh}"
  + ".light{background:#f1f5f9;color:#0f172a}.dark{background:#0b1220;color:#f1f5f9}"
  + "main{max-width:30rem;min-height:100vh;margin:0 auto;padding:2.5rem 1rem 1.5rem;display:flex;flex-direction:column}"
  + "header{text-align:center}"
  + ".logo{width:5.5rem;height:5.5rem;border-radius:50%;margin:0 auto 1rem;display:flex;align-items:center;justify-content:center;font-size:2.25rem;font-weight:700}"
  + ".light .logo{background:#0f766e;color:#fff}.dark .logo{background:#2dd4bf;color:#042f2e}"
  + "h1{font-size:1.5rem;line-height:1.25;margin:0;overflow-wrap:anywhere}"
  + ".desc{margin:.5rem 0 0;overflow-wrap:anywhere}.light .desc{color:#475569}.dark .desc{color:#cbd5e1}"
  + "ul{list-style:none;margin:2rem 0 0;padding:0;display:grid;gap:.75rem}"
  + "a{display:flex;align-items:center;gap:.875rem;min-height:3.5rem;padding:.75rem 1rem;border:1px solid;border-radius:1rem;text-decoration:none;font-weight:600}"
  + ".light a{background:#fff;color:#0f172a;border-color:#e2e8f0;box-shadow:0 1px 2px rgba(15,23,42,.06)}"
  + ".dark a{background:#111827;color:#f1f5f9;border-color:#334155}"
  + ".light a:hover{border-color:#0f766e}.dark a:hover{border-color:#2dd4bf}"
  + "a:focus-visible{outline:3px solid #f59e0b;outline-offset:2px}"
  + ".icon,.arrow{flex:none;display:flex}.light .icon{color:#0f766e}.dark .icon{color:#2dd4bf}"
  + ".label{flex:1;overflow-wrap:anywhere}.arrow{opacity:.7}"
  + "footer{margin-top:auto;padding-top:2.5rem;text-align:center;font-size:.8125rem}.light footer{color:#475569}.dark footer{color:#94a3b8}";
const menuStyleHash = createHash("sha256").update(menuStyle, "utf8").digest("base64");
export const menuCsp = `default-src 'none'; style-src 'sha256-${menuStyleHash}'; img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

const svg = (paths: string) => `<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="24" height="24" fill="none" `
  + `stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
const icons: Record<PublicMenuButton["type"], string> = {
  WEBSITE: svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'),
  SCHEDULING: svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/>'),
  FOOD_MENU: svg('<path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 3c-2.5 2-2.5 6 0 8v10"/>'),
};
const chevron = svg('<path d="M9 6l6 6-6 6"/>');

// Escape de TEXTO e de ATRIBUTO (aspas incluidas). Textos ja sao validados no banco; o escape e a segunda barreira.
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string);
}

// Identidade neutra: primeiro grafema do nome (emoji/acento combinado inteiros), em maiusculas.
export function menuInitial(name: string): string {
  const first = new Intl.Segmenter("pt-BR", { granularity: "grapheme" }).segment(name)[Symbol.iterator]().next().value?.segment ?? "";
  return first.toLocaleUpperCase("pt-BR");
}

export function renderMenuPage(menu: PublicMenu): string {
  const theme = menu.theme === "DARK" ? "dark" : "light";
  const name = escapeHtml(menu.name);
  const items = menu.buttons.map(button => `<li><a href="${escapeHtml(button.url)}" rel="noopener noreferrer nofollow" referrerpolicy="no-referrer">`
    + `<span class="icon">${icons[button.type]}</span><span class="label">${escapeHtml(button.title)}</span>`
    + `<span class="arrow">${chevron}</span></a></li>`).join("");
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">`
    + `<meta name="robots" content="noindex, nofollow"><meta name="color-scheme" content="${theme}"><title>${name}</title>`
    + `<style>${menuStyle}</style></head><body class="${theme}"><main><header>`
    + `<div class="logo" aria-hidden="true">${escapeHtml(menuInitial(menu.name))}</div><h1>${name}</h1>`
    + (menu.description === null ? "" : `<p class="desc">${escapeHtml(menu.description)}</p>`)
    + `</header><nav aria-label="Links de ${name}"><ul>${items}</ul></nav><footer>Powered by ADSCOM</footer></main></body></html>`;
}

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
  if (decision.kind === "MENU") {
    // C11: 200 sem cache; sem cookies; a pagina so existe pela URL permanente da placa.
    const body = renderMenuPage(decision.menu);
    return new Response(method === "HEAD" ? null : body, { status: 200, headers: {
      ...baseHeaders,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": menuCsp,
      "Content-Length": String(Buffer.byteLength(body, "utf8")),
    } });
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
