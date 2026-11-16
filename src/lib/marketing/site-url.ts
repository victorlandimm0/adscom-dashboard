// Endereço público da página comercial, usado só para montar URLs absolutas dos metadados
// (Open Graph, Twitter Cards, canônica). O domínio definitivo ainda não foi definido: sem valor válido
// em ADSCOM_SITE_URL, a página não publica imagem de compartilhamento nem URL canônica.
// Aceita apenas a origem (sem caminho, consulta ou credenciais); HTTP só para desenvolvimento local.
const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function parseSiteUrl(value: string | undefined): URL | null {
  const raw = value?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) return null;
  if (url.protocol === "https:") return new URL(url.origin);
  if (url.protocol === "http:" && localHosts.has(url.hostname)) return new URL(url.origin);
  return null;
}
