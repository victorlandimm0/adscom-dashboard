import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import nextConfig from "../next.config.ts";

// Cabeçalhos de segurança do painel, do login, do admin e da página comercial (01/12/2026).
const require = createRequire(import.meta.url);
const { pathToRegexp } = require("next/dist/compiled/path-to-regexp");
const rules = await nextConfig.headers();
const security = rules.find(rule => rule.headers.some(header => header.key === "X-Frame-Options"));
const covers = (rule, path) => { const compiled = pathToRegexp(rule.source); return (compiled.regexp ?? compiled).test(path); };
const value = (key) => security.headers.find(header => header.key === key)?.value;
const previewId = "123e4567-e89b-12d3-a456-426614174000";

test("Há uma regra de cabeçalhos de segurança com os valores esperados", () => {
  assert.ok(security, "regra ausente");
  assert.equal(value("X-Frame-Options"), "DENY");
  assert.equal(value("Content-Security-Policy"), "frame-ancestors 'none'");
  assert.equal(value("X-Content-Type-Options"), "nosniff");
  assert.equal(value("Referrer-Policy"), "strict-origin-when-cross-origin");
  assert.match(value("Permissions-Policy"), /camera=\(\).*microphone=\(\).*geolocation=\(\)/);
  assert.match(value("Strict-Transport-Security"), /^max-age=\d{7,}$/);
  assert.doesNotMatch(value("Strict-Transport-Security"), /preload|includeSubDomains/); // sem compromisso irreversível
});

test("A regra cobre painel, login, admin, autenticação e a página comercial", () => {
  for (const path of ["/", "/login", "/app", "/app/nfc", "/app/nfc/menus", `/app/nfc/menus/${previewId}`, "/admin", "/admin/empresas/1", "/auth/callback"]) {
    assert.equal(covers(security, path), true, path);
  }
});

test("A regra NÃO cobre as rotas públicas, os ativos estáticos nem a prévia do editor (embutida em iframe do próprio site)", () => {
  for (const path of ["/p/AbCdEfGhIjKlMnOpQrStUA", "/p/AbCdEfGhIjKlMnOpQrStUA/imagem/capa-0123456789abcdef.webp", "/p/AbCdEfGhIjKlMnOpQrStUA/pix",
    "/menu/extras.0123456789ab.js", "/fonts/menu/sora-latin.0123456789ab.woff2", "/_next/static/chunks/app.js", `/app/nfc/menus/${previewId}/previa`]) {
    assert.equal(covers(security, path), false, path);
  }
});

test("As regras de cache imutável das fontes e do script do menu continuam existindo", () => {
  const cache = rules.filter(rule => rule.headers.some(header => header.key === "Cache-Control" && /immutable/.test(header.value)));
  assert.equal(cache.length, 2);
  assert.equal(covers(cache[0], "/fonts/menu/sora-latin.0123456789ab.woff2"), true);
  assert.equal(covers(cache[1], "/menu/extras.0123456789ab.js"), true);
});
