// 08F.4: conteudo dos paineis da barra P3 (Pix/Wi-Fi a partir do 08F.2/08F.3). Unica forma aceita pelo renderizador:
// toda interpolacao e escapada (texto e atributo); trechos ja seguros podem ser aninhados ou passados em listas.
// Nunca aceitar string crua como corpo de painel.
const brand = Symbol("extrasHtml");
export type ExtrasHtml = { readonly html: string; readonly [brand]: true };

const escape = (value: string) =>
  value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string);

export function isExtrasHtml(value: unknown): value is ExtrasHtml {
  return typeof value === "object" && value !== null && (value as Record<symbol, unknown>)[brand] === true;
}

function part(value: unknown): string {
  if (value === null || value === undefined || value === false) return "";
  if (isExtrasHtml(value)) return value.html;
  if (Array.isArray(value)) return value.map(part).join("");
  return escape(String(value));
}

export function extrasHtml(strings: TemplateStringsArray, ...values: unknown[]): ExtrasHtml {
  let html = strings[0];
  values.forEach((value, index) => { html += part(value) + strings[index + 1]; });
  return Object.freeze({ html, [brand]: true as const });
}
