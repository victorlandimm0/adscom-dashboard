import test from "node:test";
import assert from "node:assert/strict";
import { randomPlateCode, runSmoke, summarize } from "../scripts/smoke-public-lib.mjs";

// Servidor de mentira: valida o roteiro de verificação sem rede, sem banco e sem servidor real.
const secure = { "x-frame-options": "DENY", "content-security-policy": "frame-ancestors 'none'", "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin", "permissions-policy": "camera=()", "strict-transport-security": "max-age=31536000" };
const neutral = (body = "<h1>Indisponível</h1>") => new Response(body, { status: 404, headers: { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow", "content-type": "text/html" } });
const plate = "AbCdEfGhIjKlMnOpQrStUA";

function fakeSite({ drop = [], leak = false, limitAfter = 0 } = {}) {
  const hits = new Map();
  return async (url) => {
    const { pathname } = new URL(url);
    const headers = (extra = {}) => { const all = { ...secure, ...extra }; for (const key of drop) delete all[key]; return all; };
    if (pathname === "/") return new Response("<h1>ADSCOM</h1>", { status: 200, headers: headers({ "content-type": "text/html" }) });
    if (pathname === "/login") return new Response("<h1>Entrar</h1>", { status: 200, headers: headers({ "content-type": "text/html", "cache-control": "private, no-store" }) });
    if (pathname === "/app") return new Response(null, { status: 307, headers: { location: "/login" } });
    if (pathname === `/p/${plate}`) return new Response(`<h1>Café</h1><img src="/p/${plate}/imagem/capa-0123456789abcdef.webp">`, { status: 200, headers: { "cache-control": "no-store", "content-security-policy": "default-src 'none'", "content-type": "text/html" } });
    if (pathname === `/p/${plate}/imagem/capa-0123456789abcdef.webp`) return new Response("img", { status: 200, headers: { "content-type": "image/webp" } });
    if (pathname.endsWith("/pix")) return new Response("{}", { status: 403 });
    if (pathname.startsWith("/p/")) {
      const count = (hits.get(pathname) ?? 0) + 1; hits.set(pathname, count);
      if (limitAfter && count > limitAfter) return new Response("limite", { status: 429, headers: { "retry-after": "3" } });
      return leak ? neutral("postgres error: connection refused") : neutral();
    }
    return new Response("?", { status: 500 });
  };
}

test("Instalação correta: todas as verificações passam", async () => {
  const results = await runSmoke("https://placa.example", {}, fakeSite());
  assert.equal(results.length, 6);
  assert.deepEqual(summarize(results), { total: 6, failed: 0 });
});

test("Detecta cabeçalho de segurança ausente no painel e na página comercial", async () => {
  const results = await runSmoke("https://placa.example", {}, fakeSite({ drop: ["x-frame-options"] }));
  const failed = results.filter(result => !result.ok);
  assert.equal(failed.length, 2);
  assert.ok(failed.every(result => result.details.some(detail => /X-Frame-Options/.test(detail))));
});

test("HSTS só é exigido em HTTPS", async () => {
  const drop = ["strict-transport-security"];
  assert.equal(summarize(await runSmoke("http://localhost:3000", {}, fakeSite({ drop }))).failed, 0);
  const https = await runSmoke("https://placa.example", {}, fakeSite({ drop }));
  assert.equal(summarize(https).failed, 2);
  assert.ok(https.flatMap(result => result.details).some(detail => /Strict-Transport-Security/.test(detail)));
});

test("Detecta vazamento de detalhe técnico no 404 público", async () => {
  const results = await runSmoke("https://placa.example", {}, fakeSite({ leak: true }));
  assert.ok(results.flatMap(result => result.details).some(detail => /vaza detalhe/.test(detail)));
});

test("Falha de rede vira falha explicada, sem derrubar o roteiro", async () => {
  const results = await runSmoke("https://placa.example", {}, async () => { throw new Error("ECONNREFUSED"); });
  assert.equal(results.length, 6);
  assert.ok(results.every(result => !result.ok && result.details[0].startsWith("erro de rede")));
});

test("Placa real: confere página, CSP, sem cookies e as imagens", async () => {
  const results = await runSmoke("https://placa.example", { plate }, fakeSite());
  assert.equal(results.length, 7);
  assert.equal(summarize(results).failed, 0);
});

test("Rajada de limite: passa com 429 e Retry-After; avisa quando não houver 429", async () => {
  const limited = await runSmoke("https://placa.example", { probeLimits: true }, fakeSite({ limitAfter: 120 }));
  assert.equal(summarize(limited).failed, 0);
  const open = await runSmoke("https://placa.example", { probeLimits: true }, fakeSite());
  const probe = open.at(-1);
  assert.equal(probe.ok, false);
  assert.match(probe.details[0], /nenhum 429/);
});

test("Código aleatório tem o formato real de placa e é diferente a cada chamada", () => {
  const seen = new Set();
  for (let i = 0; i < 50; i++) { const code = randomPlateCode(); assert.match(code, /^[A-Za-z0-9_-]{21}[AQgw]$/); seen.add(code); }
  assert.equal(seen.size, 50);
});
