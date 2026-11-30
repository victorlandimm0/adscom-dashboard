import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { buildMenuExtras } from "../scripts/build-menu-extras.mjs";
import { menuExtrasScript } from "../src/lib/nfc/public-extras/manifest.ts";
import { extrasHtml } from "../src/lib/nfc/public-extras/safe-html.ts";
import { buildResolverResponse, publicMenuPage, renderMenuPage } from "../src/lib/nfc/public-resolver-response.ts";

// 08F.4: infraestrutura da barra P3 e dos paineis (sem Pix/Wi-Fi reais: chegam no 08F.2/08F.3).
const code = "AbCdEfGhIjKlMnOpQrStUA";
const menu = (overrides = {}) => ({ name: "Café Central", description: null, theme: "LIGHT", identity: null,
  buttons: [{ type: "WEBSITE", title: "Site", url: "https://cafe.example.com/" }], ...overrides });
const styles = (html) => [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m => m[1]);
const hashOf = (css) => `'sha256-${createHash("sha256").update(css, "utf8").digest("base64")}'`;
const nonce = "bm9uY2UtZGUtdGVzdGUxMg==";
// Paineis de TESTE (somente aqui): o conteudo real vira do 08F.2/08F.3.
const panels = [
  { id: "pix", label: "Pagar com Pix", shortLabel: "Pix", title: "Pagar com Pix",
    body: extrasHtml`<p class="nota">Recebedor: ${"Café <b>Teste</b>"}</p><div data-qr="${"QR-TESTE"}" data-qr-label="${"QR de teste"}"></div>${
      extrasHtml`<button type="button" class="btn pri" data-copiar="${"TEXTO-TESTE"}">Copiar</button>`}` },
  { id: "wifi", label: "Wi-Fi", shortLabel: "Wi-Fi", title: "Wi-Fi da unidade", body: extrasHtml`<p>${"Rede \"Teste\""}</p>` },
];

test("Chegada etapa 3: sem extras, so o script proprio (toque); sem barra, paineis nem connect-src", () => {
  const { html, csp } = renderMenuPage(publicMenuPage(code, menu()), { nonce });
  assert.ok(!/class="dock|<dialog|id="vivo"/i.test(html) && !html.includes("tem-extras"));
  const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0][1], ` src="${menuExtrasScript.file}" integrity="${menuExtrasScript.integrity}" nonce="${nonce}" defer`);
  assert.ok(csp.includes(`script-src 'nonce-${nonce}'`) && !csp.includes("connect-src") && !csp.includes("unsafe"));
  assert.equal(styles(html).length, 1, "CSS dos extras so com extras");
  const response = buildResolverResponse({ kind: "MENU", menu: menu() }, "GET", code);
  assert.ok(!response.headers.get("content-security-policy").includes("connect-src"), "sem Pix: sem connect-src");
});

test("08F.4 com extras: barra P3, paineis acessiveis e um unico script proprio com nonce e integridade", () => {
  const { html, csp } = renderMenuPage({ ...publicMenuPage(code, menu()), extras: panels }, { nonce });
  assert.match(html, /<body class="light tem-extras">/);
  assert.ok(html.includes('<nav class="dock" aria-label="Serviços desta unidade"><div class="dock-in">'));
  assert.ok(html.includes('<button type="button" class="seg" data-abre="painel-pix" aria-haspopup="dialog" aria-controls="painel-pix">'));
  assert.ok(html.includes('<span class="txt"><span class="lg">Pagar com </span>Pix</span>') || html.includes('<span class="txt">Pagar com Pix</span>'));
  assert.ok(html.includes('<dialog class="sheet" id="painel-pix" aria-labelledby="painel-pix-t">'));
  assert.ok(html.includes('<h2 id="painel-pix-t" tabindex="-1">Pagar com Pix</h2>') && html.includes('data-fecha aria-label="Fechar"'));
  assert.ok(html.includes('<div id="vivo" class="sr" aria-live="polite"></div>'));
  // Conteudo escapado: nenhuma marcacao vinda dos dados.
  assert.ok(html.includes("Recebedor: Café &lt;b&gt;Teste&lt;/b&gt;") && html.includes("Rede &quot;Teste&quot;"));
  assert.ok(html.includes('data-qr="QR-TESTE"') && html.includes('data-copiar="TEXTO-TESTE"'));
  // Um unico script: externo, da propria origem, com nonce e integridade; nenhum script inline.
  const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0][2], "", "sem conteudo inline");
  assert.equal(scripts[0][1], ` src="${menuExtrasScript.file}" integrity="${menuExtrasScript.integrity}" nonce="${nonce}" defer`);
  assert.ok(!/\son[a-z]+=|\sstyle=|javascript:/i.test(html), "sem handlers, estilos inline ou javascript:");
  // CSP: estilos por hash (fixo + extras), script somente por nonce, nada de unsafe nem origens externas.
  const sources = styles(html).map(hashOf).join(" ");
  assert.equal(csp, `default-src 'none'; style-src ${sources}; img-src 'self'; font-src 'self'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
  assert.ok(!csp.includes("unsafe") && !csp.includes("http"));
  // 08F.2/08F.3: connect-src 'self' somente com paineis (Pix ou Wi-Fi, ambos buscam dados na propria origem); sem extras, nunca.
  assert.ok(renderMenuPage({ ...publicMenuPage(code, menu()), extras: [panels[1]] }, { nonce }).csp.includes("connect-src 'self'"));
  assert.ok(!renderMenuPage(publicMenuPage(code, menu()), { nonce }).csp.includes("connect-src"));
  // O CSS dos extras so entra quando ha extras (bloco proprio).
  assert.equal(styles(html).length, 2);
  assert.ok(styles(html)[1].includes(".dock{") && styles(html)[1].includes("prefers-reduced-motion") && styles(html)[1].includes("env(safe-area-inset-bottom)"));
  assert.ok(!styles(renderMenuPage(publicMenuPage(code, menu())).html).some(css => css.includes(".dock{")));
});

test("08F.4 nonce por resposta e somente paineis conhecidos", () => {
  const a = renderMenuPage({ ...publicMenuPage(code, menu()), extras: panels });
  const b = renderMenuPage({ ...publicMenuPage(code, menu()), extras: panels });
  const n = (csp) => csp.match(/'nonce-([A-Za-z0-9+/=]+)'/)[1];
  assert.notEqual(n(a.csp), n(b.csp), "nonce novo a cada resposta");
  assert.ok(n(a.csp).length >= 22);
  assert.throws(() => renderMenuPage({ ...publicMenuPage(code, menu()), extras: [{ ...panels[0], id: "outro" }] }), "painel desconhecido recusado");
  assert.throws(() => renderMenuPage({ ...publicMenuPage(code, menu()), extras: [panels[0], panels[0]] }), "painel repetido recusado");
  assert.throws(() => renderMenuPage({ ...publicMenuPage(code, menu()), extras: [{ ...panels[0], body: "<script>x</script>" }] }), "corpo sem extrasHtml recusado");
});

test("08F.4 extrasHtml escapa toda interpolacao", () => {
  assert.equal(extrasHtml`<p title="${'"><script>'}">${"<i>&</i>"}</p>`.html, '<p title="&quot;&gt;&lt;script&gt;">&lt;i&gt;&amp;&lt;/i&gt;</p>');
  assert.equal(extrasHtml`<div>${extrasHtml`<b>${"<x>"}</b>`}</div>`.html, "<div><b>&lt;x&gt;</b></div>", "trecho seguro aninhado nao e escapado de novo");
  assert.equal(extrasHtml`${["<a>", extrasHtml`<i>ok</i>`]}`.html, "&lt;a&gt;<i>ok</i>", "listas");
});

test("08F.4 script publicado = construcao atual (biblioteca MIT embutida, sem APIs perigosas)", async () => {
  const built = await buildMenuExtras();
  const file = new URL(`../public${menuExtrasScript.file}`, import.meta.url);
  assert.ok(existsSync(file), menuExtrasScript.file);
  const published = readFileSync(file, "utf8");
  assert.equal(published, built.code, "rode: node scripts/build-menu-extras.mjs");
  assert.match(menuExtrasScript.file, /^\/menu\/extras\.[0-9a-f]{12}\.js$/);
  assert.equal(menuExtrasScript.file, `/menu/extras.${createHash("sha256").update(published, "utf8").digest("hex").slice(0, 12)}.js`);
  assert.equal(menuExtrasScript.integrity, `sha384-${createHash("sha384").update(published, "utf8").digest("base64")}`);
  assert.ok(published.includes("Copyright (c) 2009 Kazuhiko Arase") && published.includes("MIT license"), "aviso de licenca preservado");
  const own = readFileSync(new URL("../src/lib/nfc/public-extras/menu-extras.client.js", import.meta.url), "utf8");
  assert.ok(!/\beval\(|new Function|innerHTML|outerHTML|insertAdjacentHTML|document\.write|XMLHttpRequest|import\(|localStorage|sessionStorage|setAttribute\(\s*["']style/.test(own),
    "script proprio sem APIs perigosas");
  // 08F.2/08F.3: DUAS chamadas de rede (Pix e Wi-Fi), so para as rotas dos paineis na propria origem, sem credenciais, cache ou redirecionamento.
  assert.equal((own.match(/fetch\(/g) ?? []).length, 2);
  assert.match(own, /fetch\(endpoint, \{ method: "POST"[\s\S]{0,200}credentials: "omit", cache: "no-store", redirect: "error"/);
  assert.match(own, /fetch\(caixa\.getAttribute\("data-wifi"\), \{ method: "POST"[\s\S]{0,200}credentials: "omit", cache: "no-store", redirect: "error"/);
  assert.ok(published.startsWith("/*") && published.trimEnd().endsWith("})();"), "escopo fechado (sem globais)");
});

test("08F.4 cache imutavel do script versionado", async () => {
  const { default: config } = await import("../next.config.ts");
  const rules = await config.headers();
  assert.ok(rules.some(r => r.source === "/menu/:file(extras\\.[0-9a-f]{12}\\.js)"
    && r.headers.some(h => h.key === "Cache-Control" && h.value === "public, max-age=31536000, immutable")));
});
