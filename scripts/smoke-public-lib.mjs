// Verificação pública (somente leitura) de uma instalação do ADSCOM: cabeçalhos de segurança, respostas neutras das
// rotas públicas e, opcionalmente, uma placa real. Não usa login, cookies nem credenciais. Usa só GET e HEAD, e um POST
// sem origem que deve ser recusado. Uso: node scripts/smoke-public.mjs https://dominio [--plate CODIGO] [--probe-limits]
import { randomBytes } from "node:crypto";

// Código permanente no formato real (16 bytes em Base64URL canônico), mas aleatório: não existe em nenhum banco.
export const randomPlateCode = () => randomBytes(16).toString("base64url");

const securityFailures = (response, https) => {
  const header = (name) => response.headers.get(name);
  const failures = [];
  if (header("x-frame-options") !== "DENY") failures.push(`X-Frame-Options esperado DENY, veio ${header("x-frame-options") ?? "ausente"}`);
  if (!/frame-ancestors 'none'/.test(header("content-security-policy") ?? "")) failures.push("Content-Security-Policy sem frame-ancestors 'none'");
  if (header("x-content-type-options") !== "nosniff") failures.push("X-Content-Type-Options ausente");
  if (!header("referrer-policy")) failures.push("Referrer-Policy ausente");
  if (!header("permissions-policy")) failures.push("Permissions-Policy ausente");
  if (https && !/max-age=\d+/.test(header("strict-transport-security") ?? "")) failures.push("Strict-Transport-Security ausente em HTTPS");
  return failures;
};

const neutralFailures = (response, label) => {
  const failures = [];
  if (response.status !== 404) failures.push(`${label}: esperado 404, veio ${response.status}`);
  if (!/no-store/.test(response.headers.get("cache-control") ?? "")) failures.push(`${label}: Cache-Control sem no-store`);
  if (!/noindex/.test(response.headers.get("x-robots-tag") ?? "")) failures.push(`${label}: X-Robots-Tag sem noindex`);
  if (response.headers.get("set-cookie")) failures.push(`${label}: não deve definir cookies`);
  return failures;
};

export async function runSmoke(baseUrl, options = {}, fetchImpl = fetch) {
  const base = new URL(baseUrl);
  const https = base.protocol === "https:";
  const get = (path, init = {}) => fetchImpl(new URL(path, base), { redirect: "manual", signal: AbortSignal.timeout(15_000), ...init });
  const results = [];
  const check = async (name, fn) => {
    try { const failures = await fn(); results.push({ name, ok: failures.length === 0, details: failures }); }
    catch (error) { results.push({ name, ok: false, details: [`erro de rede: ${error instanceof Error ? error.message : String(error)}`] }); }
  };

  await check("Página comercial (/): 200, HTML e cabeçalhos de segurança", async () => {
    const response = await get("/");
    const failures = response.status === 200 ? [] : [`esperado 200, veio ${response.status}`];
    if (!/text\/html/.test(response.headers.get("content-type") ?? "")) failures.push("não é HTML");
    return [...failures, ...securityFailures(response, https)];
  });

  await check("Login (/login): 200, sem cache e cabeçalhos de segurança", async () => {
    const response = await get("/login");
    const failures = response.status === 200 ? [] : [`esperado 200, veio ${response.status}`];
    if (!/no-store/.test(response.headers.get("cache-control") ?? "")) failures.push("Cache-Control sem no-store");
    return [...failures, ...securityFailures(response, https)];
  });

  await check("Painel (/app) sem login redireciona para /login", async () => {
    const response = await get("/app");
    const location = response.headers.get("location") ?? "";
    return [302, 303, 307, 308].includes(response.status) && /\/login/.test(location) ? [] : [`esperado redirecionamento para /login, veio ${response.status} ${location}`];
  });

  const unknown = randomPlateCode();
  let unknownBody = null;
  await check("Placa inexistente (/p/código): 404 neutro, sem cache, sem cookies, HEAD coerente", async () => {
    const response = await get(`/p/${unknown}`);
    unknownBody = await response.text();
    const head = await get(`/p/${unknown}`, { method: "HEAD" });
    const failures = neutralFailures(response, "GET");
    if (head.status !== response.status) failures.push(`HEAD ${head.status} diferente do GET ${response.status}`);
    if (/postgres|supabase|stack|exception|SELECT /i.test(unknownBody)) failures.push("a resposta vaza detalhe técnico");
    return failures;
  });

  await check("Código malformado responde igual ao inexistente (sem enumeração)", async () => {
    const response = await get("/p/curto");
    const body = await response.text();
    const failures = neutralFailures(response, "malformado");
    if (unknownBody !== null && body !== unknownBody) failures.push("o corpo difere do 404 de código inexistente");
    return failures;
  });

  await check("Imagem e POST públicos de placa inexistente são recusados com neutralidade", async () => {
    const image = await get(`/p/${unknown}/imagem/perfil-0123456789abcdef.webp`);
    const failures = [];
    if (image.status !== 404) failures.push(`imagem: esperado 404, veio ${image.status}`);
    const post = await get(`/p/${unknown}/pix`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ valor: "", versao: "0123456789abcdef" }) });
    if (![403, 404].includes(post.status)) failures.push(`POST /pix sem origem: esperado 403 ou 404, veio ${post.status}`);
    return failures;
  });

  if (options.plate) {
    const code = options.plate;
    await check(`Placa real (/p/${code.slice(0, 4)}…): 200 ou 302, sem cache e sem cookies`, async () => {
      const response = await get(`/p/${code}`);
      const failures = [];
      if (![200, 302].includes(response.status)) failures.push(`esperado 200 ou 302, veio ${response.status}`);
      if (!/no-store/.test(response.headers.get("cache-control") ?? "")) failures.push("Cache-Control sem no-store");
      if (response.headers.get("set-cookie")) failures.push("a página pública não deve definir cookies");
      if (response.status === 200) {
        if (!/default-src/.test(response.headers.get("content-security-policy") ?? "")) failures.push("sem Content-Security-Policy");
        const html = await response.text();
        if (!/<h1/.test(html)) failures.push("a página não tem título (h1)");
        const images = [...new Set([...html.matchAll(new RegExp(`/p/${code}/imagem/[A-Za-z0-9._-]+\\.webp`, "g"))].map((match) => match[0]))];
        for (const path of images) {
          const image = await get(path);
          if (image.status !== 200) failures.push(`imagem ${path.split("/").pop()}: esperado 200, veio ${image.status}`);
          else if (image.headers.get("content-type") !== "image/webp") failures.push(`imagem ${path.split("/").pop()}: tipo ${image.headers.get("content-type")}`);
        }
      }
      return failures;
    });
  }

  if (options.probeLimits) {
    await check("Limite de taxa: uma rajada na mesma placa deve acabar em 429 com Retry-After (só use em ensaio)", async () => {
      const code = randomPlateCode();
      let limited = null;
      for (let i = 0; i < 150 && !limited; i++) { const response = await get(`/p/${code}`); if (response.status === 429) limited = response; else await response.text(); }
      if (!limited) return ["nenhum 429 em 150 pedidos (em hospedagem com várias instâncias isso pode acontecer; confira as regras da borda)"];
      return Number(limited.headers.get("retry-after")) >= 1 ? [] : ["429 sem Retry-After"];
    });
  }
  return results;
}

export const summarize = (results) => ({ total: results.length, failed: results.filter((result) => !result.ok).length });
