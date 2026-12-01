import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { classifyResolution, readPublicMenu } from "../src/lib/nfc/public-resolver.ts";
import { existsSync, readFileSync } from "node:fs";
import { buildResolverResponse, escapeHtml, framingCss, menuBrandOf, menuInitial, publicMenuPage, renderMenuPage } from "../src/lib/nfc/public-resolver-response.ts";

const cp = (...points) => String.fromCodePoint(...points);
const menu = (overrides = {}) => ({ name: "Café Central", description: "Desde 1990", theme: "LIGHT",
  buttons: [{ type: "WEBSITE", title: "Site", url: "https://cafe.example.com/" },
    { type: "SCHEDULING", title: "Reservas", url: "https://agenda.example.com/r?x=1&y=2" }], identity: null, ...overrides });
const row = (decision) => ({ executor: "nfc_resolver_executor", decision });

test("decisao MENU validada com o mesmo contrato do banco (C8: desvio = erro)", () => {
  assert.deepEqual(classifyResolution(row({ kind: "MENU", menu: menu() })), { kind: "MENU", menu: menu() });
  assert.deepEqual(classifyResolution(row({ kind: "MENU", menu: menu({ description: null, theme: "DARK" }) })).kind, "MENU");
  const invalid = [
    { kind: "MENU", menu: menu(), extra: 1 },
    { kind: "MENU", menu: { ...menu(), id: "x" } },
    { kind: "MENU", menu: menu({ name: "" }) },
    { kind: "MENU", menu: menu({ name: `Cafe${cp(0x301)}` }) },
    { kind: "MENU", menu: menu({ description: "a\nb" }) },
    { kind: "MENU", menu: menu({ theme: "BLUE" }) },
    { kind: "MENU", menu: menu({ buttons: [] }) },
    { kind: "MENU", menu: menu({ buttons: Array.from({ length: 11 }, () => menu().buttons[0]) }) },
    { kind: "MENU", menu: menu({ buttons: [{ type: "GOOGLE_REVIEW", title: "G", url: "https://g.example.com/" }] }) },
    { kind: "MENU", menu: menu({ buttons: [{ type: "WEBSITE", title: "S", url: "http://cafe.example.com/" }] }) },
    { kind: "MENU", menu: menu({ buttons: [{ type: "WEBSITE", title: "S", url: "javascript:alert(1)" }] }) },
    { kind: "MENU", menu: menu({ buttons: [{ type: "WEBSITE", title: "S", url: "https://a.example.com/", position: 1 }] }) },
    { kind: "MENU", menu: menu({ buttons: [{ type: "WEBSITE", title: "t".repeat(41), url: "https://a.example.com/" }] }) },
  ];
  for (const decision of invalid) assert.deepEqual(classifyResolution(row(decision)), { kind: "ERROR" }, JSON.stringify(decision).slice(0, 90));
  assert.deepEqual(classifyResolution({ executor: "postgres", decision: { kind: "MENU", menu: menu() } }), { kind: "ERROR" }, "credencial privilegiada");
  assert.equal(readPublicMenu(null), null);
});

const styles = (html) => [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m => m[1]);
const hashOf = (css) => `'sha256-${createHash("sha256").update(css, "utf8").digest("base64")}'`;
// CSP exata: somente os blocos <style> servidos (por hash), imagens e fontes da propria origem, nada mais.
// Etapa 3 ("Chegada"): o script proprio vai em TODOS os menus, autorizado somente pelo nonce da propria resposta.
const ownScript = /<script src="\/menu\/extras\.[0-9a-f]{12}\.js" integrity="sha384-[A-Za-z0-9+/=]+" nonce="([A-Za-z0-9+/=]{22,})" defer><\/script><\/body><\/html>$/;
const semScript = (html) => html.replace(ownScript, "</body></html>");
const semNonce = (text) => text.replace(/nonce-[A-Za-z0-9+/=]+'/g, "nonce-N'").replace(/nonce="[A-Za-z0-9+/=]+"/g, 'nonce="N"');
function assertCsp(html, csp) {
  const sources = styles(html).map(hashOf).join(" ");
  const nonce = html.match(ownScript)?.[1];
  assert.ok(nonce, "um unico script proprio, no fim da pagina");
  assert.equal((html.match(/<script/g) ?? []).length, 1);
  assert.equal(csp, `default-src 'none'; style-src ${sources}; img-src 'self'; font-src 'self'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
  assert.ok(!csp.includes("unsafe"), "sem unsafe-inline/unsafe-eval");
}
const v1 = "0123456789abcdef", v2 = "fedcba9876543210";
const code = "AbCdEfGhIjKlMnOpQrStUA";
const identity = { profile: { version: v1, framing: { focusX: 0.25, focusY: 0.75, zoom: 2 } },
  cover: { version: v2, framing: { focusX: 0.5, focusY: 0.1, zoom: 1 } } };
const forbidden = /<script|\son[a-z]+=|\sstyle=|<link|<iframe|<form|<object|<embed|url\(\s*["']?(?!\/fonts\/menu\/)/i;

test("Chegada: publicacao antiga sem identidade usa a inicial e a aurora de marca, sem imagens", () => {
  const { html, csp } = renderMenuPage(publicMenuPage(code, menu()));
  assert.match(html, /^<!doctype html><html lang="pt-BR">/);
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">/);
  assert.match(html, /<body class="light">/);
  assert.ok(html.includes('<div class="palco vazio"></div><div class="folha"><header><div class="face" aria-hidden="true">C</div><h1>Café Central</h1><p class="desc">Desde 1990</p></header>'));
  assert.ok(html.includes('<div class="topo" aria-hidden="true"><span class="ft">C</span><span>Café Central</span></div>'), "cabecalho compacto decorativo");
  assert.ok(!html.includes("<img"), "publicacao antiga: nenhuma imagem");
  assert.equal(styles(html).length, 1, "sem enquadramento: somente o CSS fixo");
  assertCsp(html, csp);
  assert.ok(!forbidden.test(semScript(html)), "sem scripts, handlers, estilos inline, recursos externos ou formularios");
});

test("M3.2 identidade publicada: foto e capa pela rota publica da placa, enquadramento por hash, sem IDs nem caminhos", () => {
  const page = publicMenuPage(code, menu({ identity }));
  assert.deepEqual(page.identity, { profile: { src: `/p/${code}/imagem/perfil-${v1}.webp`, framing: identity.profile.framing },
    cover: { src: `/p/${code}/imagem/capa-${v2}.webp`, framing: identity.cover.framing } });
  const { html, csp } = renderMenuPage(page);
  assert.ok(html.includes(`<div class="palco"><img class="ic" src="/p/${code}/imagem/capa-${v2}.webp" alt="" decoding="async" fetchpriority="high"></div>`));
  assert.ok(html.includes(`<div class="folha"><header><div class="face foto" aria-hidden="true"><img class="ip" src="/p/${code}/imagem/perfil-${v1}.webp" alt="" decoding="async"></div><h1>Café Central</h1>`));
  const [base, framing] = styles(html);
  assert.ok(base.includes("@font-face") && !base.includes("object-position:25%"), "CSS fixo separado do enquadramento");
  assert.equal(framing, ".ic{object-position:50% 10%;transform:scale(1);transform-origin:50% 10%}"
    + ".ip{object-position:25% 75%;transform:scale(2);transform-origin:25% 75%}");
  assertCsp(html, csp);
  assert.ok(!forbidden.test(semScript(html)));
  assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-|master\.webp|storage/i.test(html), "sem IDs ou caminhos do Storage");
  for (const src of html.matchAll(/<img[^>]*\ssrc="([^"]*)"/g)) assert.match(src[1], /^\/p\//, "imagens somente pela rota publica da propria origem");
  // CSS fixo: mesmo conteudo em respostas diferentes; o bloco de enquadramento muda com a publicacao.
  const other = renderMenuPage(publicMenuPage(code, menu({ identity: { ...identity, profile: { version: v2, framing: { focusX: 0, focusY: 1, zoom: 1.5 } } } })));
  assert.equal(styles(other.html)[0], base);
  assert.equal(styles(other.html)[1], ".ic{object-position:50% 10%;transform:scale(1);transform-origin:50% 10%}"
    + ".ip{object-position:0% 100%;transform:scale(1.5);transform-origin:0% 100%}");
  assert.notEqual(other.csp, csp);
});

test("Chegada: capa ausente ou oculta: aurora com a foto de perfil na borda da folha; tema escuro", () => {
  const { html, csp } = renderMenuPage(publicMenuPage(code, menu({ theme: "DARK", description: null, identity: { ...identity, cover: null } })));
  assert.match(html, /<body class="dark">/);
  assert.match(html, /<meta name="color-scheme" content="dark">/);
  assert.match(html, /<meta name="theme-color" content="#030407">/, "barra do navegador no Midnight Black");
  assert.ok(html.includes(`<div class="palco vazio"></div><div class="folha"><header><div class="face foto" aria-hidden="true"><img class="ip" src="/p/${code}/imagem/perfil-${v1}.webp"`));
  assert.ok(!html.includes('class="desc"'), "sem descricao: nada renderizado");
  assert.equal((html.match(/<img/g) ?? []).length, 2, "foto de perfil e a mesma no cabecalho compacto");
  assert.equal(styles(html)[1], ".ip{object-position:25% 75%;transform:scale(2);transform-origin:25% 75%}");
  assertCsp(html, csp);
});

test("Chegada: tres niveis de botoes, rodape e fontes auto-hospedadas com licenca", () => {
  const { html } = renderMenuPage(publicMenuPage(code, menu()));
  assert.ok(html.includes('<li class="heroi"><a class="tile" data-tipo="WEBSITE" href="https://cafe.example.com/"'), "1o botao = acao-heroi");
  assert.ok(html.includes('<li class="atalho so"><a class="tile" data-tipo="SCHEDULING" href="https://agenda.example.com/r?x=1&amp;y=2" rel="noopener noreferrer nofollow" referrerpolicy="no-referrer"><span class="ico">'),
    "atalho unico ocupa a linha");
  assert.ok(html.includes('<span class="label">Reservas</span><span class="go">'));
  assert.ok(html.includes('<nav aria-label="Links de Café Central"><ul class="links">'));
  // Dez botoes: heroi, quatro atalhos (numero par: nenhum sozinho) e cinco itens de lista (inicio e fim marcados).
  const ten = Array.from({ length: 10 }, (_, i) => ({ type: "WEBSITE", title: `B${i + 1}`, url: `https://b${i + 1}.example.com/` }));
  const levels = [...renderMenuPage(publicMenuPage(code, menu({ buttons: ten }))).html.matchAll(/<li class="([^"]+)">/g)].map(m => m[1]);
  assert.deepEqual(levels, ["heroi", "atalho", "atalho", "atalho", "atalho", "item ini", "item", "item", "item", "item fim"]);
  const six = [...renderMenuPage(publicMenuPage(code, menu({ buttons: ten.slice(0, 6) }))).html.matchAll(/<li class="([^"]+)">/g)].map(m => m[1]);
  assert.deepEqual(six, ["heroi", "atalho", "atalho", "atalho", "atalho", "item ini fim"]);
  const four = [...renderMenuPage(publicMenuPage(code, menu({ buttons: ten.slice(0, 4) }))).html.matchAll(/<li class="([^"]+)">/g)].map(m => m[1]);
  assert.deepEqual(four, ["heroi", "atalho", "atalho", "atalho so"]);
  assert.match(html, /<footer><svg [^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/svg><span>Powered by <b>ADSCOM<\/b><\/span><\/footer>/);
  const css = styles(html)[0];
  const fonts = [...css.matchAll(/url\((\/fonts\/menu\/[a-z-]+\.[0-9a-f]{12}\.woff2)\)/g)].map(m => m[1]);
  assert.deepEqual([...new Set(fonts)].map(f => f.replace(/\.[0-9a-f]{12}\./, ".")).sort(), ["/fonts/menu/plus-jakarta-sans-latin-ext.woff2",
    "/fonts/menu/plus-jakarta-sans-latin.woff2", "/fonts/menu/sora-latin-ext.woff2", "/fonts/menu/sora-latin.woff2"]);
  // M3.3: nome versionado pelo conteudo (sha256) => cache imutavel seguro; qualquer troca de arquivo muda a URL.
  for (const font of new Set(fonts)) {
    const file = new URL(`../public${font}`, import.meta.url);
    assert.ok(existsSync(file), font);
    assert.equal(createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 12), font.match(/\.([0-9a-f]{12})\.woff2$/)[1], `${font}: versao = conteudo`);
  }
  assert.ok(existsSync(new URL("../public/fonts/menu/OFL.txt", import.meta.url)), "licenca OFL registrada");
  assert.ok(css.includes('"Segoe UI",system-ui,-apple-system,Roboto,sans-serif'), "fallback do sistema");
  assert.ok(css.includes("font-display:swap") && css.includes("prefers-reduced-motion"));
  assert.ok(css.includes("env(safe-area-inset-bottom)"), "base preparada para a barra futura (areas seguras)");
  // M3.3: fallback local com metricas ajustadas (mesmos valores do next/font) reduz o deslocamento na troca de fonte.
  assert.ok(css.includes('@font-face{font-family:"Sora Fallback";src:local("Arial");ascent-override:85.29%;descent-override:25.5%;line-gap-override:0%;size-adjust:113.73%}'));
  assert.ok(css.includes('@font-face{font-family:"Plus Jakarta Sans Fallback";src:local("Arial");ascent-override:98.88%;descent-override:21.15%;line-gap-override:0%;size-adjust:104.98%}'));
  assert.ok(css.includes('--font-d:"Sora","Sora Fallback","Segoe UI"') && css.includes('--font-b:"Plus Jakarta Sans","Plus Jakarta Sans Fallback","Segoe UI"'));
  // Chegada: palco limitado pela altura da tela (celular na horizontal: a folha continua visivel).
  assert.ok(css.includes("height:min(26rem,max(15rem,60svh))"), "palco limitado pela altura");
  // Foto de perfil grande o bastante para um logotipo inteiro (88 px no celular, 112 px no desktop).
  assert.ok(css.includes(".face{flex:none;width:5.5rem;height:5.5rem;"), "perfil de 88 px no celular");
  assert.ok(/@media \(min-width:64rem\)\{[^@]*\.face\{margin-top:2rem;width:7rem;height:7rem;/.test(css), "perfil de 112 px no desktop");
  assert.ok(css.includes(".links{list-style:none;margin:1.25rem 0 0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.5rem}"), "colunas podem encolher abaixo do conteudo (palavras longas)");
  assert.ok(css.includes(".label{min-width:0;overflow-wrap:anywhere;hyphens:auto"), "titulos longos quebram dentro do bloco");
  // Movimento: chegada e rolagem somente em CSS, desligados com prefers-reduced-motion; rolagem so com suporte.
  assert.ok(css.includes("@keyframes revela{from{clip-path:circle(0% at 50% 110%)}") && css.includes("@supports (animation-timeline:scroll())"));
  assert.ok(css.endsWith("@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}"));
});

test("M3.3 fontes do menu com cache imutavel; demais arquivos publicos inalterados", async () => {
  const { default: config } = await import("../next.config.ts");
  const rules = await config.headers();
  // Cache: so as fontes e, em 08F.4, o script versionado da barra P3 (tambem nomeado pelo conteudo).
  const cacheRules = rules.filter(rule => rule.headers.some(header => header.key === "Cache-Control"));
  assert.deepEqual(cacheRules, [{ source: "/fonts/menu/:file([a-z-]+\\.[0-9a-f]{12}\\.woff2)",
    headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
  { source: "/menu/:file(extras\\.[0-9a-f]{12}\\.js)",
    headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] }]);
  // Unica outra regra: cabecalhos de seguranca do painel e da pagina comercial (tests/security-headers.test.mjs).
  assert.equal(rules.length, cacheRules.length + 1);
});

test("M3.2 imagens fora das rotas aprovadas nunca sao renderizadas (fallback); enquadramento invalido vira o padrao", () => {
  const bad = (src) => renderMenuPage({ ...menu(), identity: { profile: { src, framing: identity.profile.framing }, cover: null } }).html;
  for (const src of ["https://evil.example.com/a.webp", "//evil.example.com/a.webp", "/p/x/imagem/perfil-zz.webp", "javascript:alert(1)",
    `/p/${code}/imagem/perfil-${v1}.webp?x=1`, `/p/${code}/imagem/perfil-${v1}.webp" onerror="x`, "/app/nfc/menus/x/identidade/y", "data:image/webp;base64,AA"]) {
    const html = bad(src);
    assert.ok(!html.includes("<img") && html.includes('<div class="face" aria-hidden="true">C</div>'), src);
  }
  assert.equal(publicMenuPage("curto", menu({ identity })).identity, null, "codigo malformado: nenhuma URL de imagem");
  const odd = renderMenuPage({ ...menu(), identity: { profile: { src: `/p/${code}/imagem/perfil-${v1}.webp`, framing: { focusX: Number.NaN, focusY: 2, zoom: 0 } }, cover: null } });
  assert.equal(styles(odd.html)[1], ".ip{object-position:50% 50%;transform:scale(1);transform-origin:50% 50%}");
  assert.equal(framingCss({ focusX: 0.33333, focusY: 0.6667, zoom: 1.23456 }), "object-position:33.33% 66.67%;transform:scale(1.2346);transform-origin:33.33% 66.67%");
});

test("escape de texto e atributo, inicial por grafema", () => {
  assert.equal(escapeHtml(`<a href="x" onclick='y'>&`), "&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;");
  const { html } = renderMenuPage(publicMenuPage(code, menu({ name: "A <b>&</b> \"x\"", buttons: [{ type: "FOOD_MENU", title: "<script>", url: "https://a.example.com/" }] })));
  assert.ok(html.includes("<h1>A &lt;b&gt;&amp;&lt;/b&gt; &quot;x&quot;</h1>") && html.includes("&lt;script&gt;") && !html.includes("<script>"));
  assert.equal(menuInitial("café"), "C");
  assert.equal(menuInitial(`e${cp(0x301)}clair`), `E${cp(0x301)}`);
  assert.equal(menuInitial(`${cp(0x1f355)} Pizza`), cp(0x1f355));
  assert.equal(menuInitial(cp(0x1f468, 0x200d, 0x1f469)), cp(0x1f468, 0x200d, 0x1f469), "sequencia ZWJ inteira");
});

test("resposta HTTP do menu: 200, no-store, sem cookies; CSP da propria pagina; GET e HEAD com os mesmos cabecalhos", async () => {
  const decision = { kind: "MENU", menu: menu({ identity }) };
  const get = buildResolverResponse(decision, "GET", code);
  const head = buildResolverResponse(decision, "HEAD", code);
  const expected = renderMenuPage(publicMenuPage(code, decision.menu));
  for (const response of [get, head]) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(semNonce(response.headers.get("content-security-policy")), semNonce(expected.csp));
    assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(response.headers.get("set-cookie"), null);
    assert.equal(response.headers.get("location"), null);
  }
  assert.deepEqual([...get.headers].map(([k, v]) => [k, semNonce(v)]), [...head.headers].map(([k, v]) => [k, semNonce(v)]));
  assert.notEqual(get.headers.get("content-security-policy"), head.headers.get("content-security-policy"), "nonce novo a cada resposta");
  const body = await get.text();
  assert.equal(semNonce(body), semNonce(expected.html));
  assertCsp(body, get.headers.get("content-security-policy"));
  assert.equal(get.headers.get("content-length"), String(Buffer.byteLength(body, "utf8")));
  assert.equal(await head.text(), "");
});

test("M3.0: identidade publica validada (versao do conteudo e enquadramento); publicacao antiga sem identidade", () => {
  const framing = { focusX: 0.25, focusY: 0.75, zoom: 2 };
  const identity = { profile: { version: "0123456789abcdef", framing }, cover: { version: "fedcba9876543210", framing: { focusX: 0.5, focusY: 0.5, zoom: 1 } } };
  assert.deepEqual(classifyResolution(row({ kind: "MENU", menu: menu({ identity }) })), { kind: "MENU", menu: menu({ identity }) });
  assert.equal(classifyResolution(row({ kind: "MENU", menu: menu({ identity: { ...identity, cover: null } }) })).kind, "MENU", "capa ausente ou oculta");
  assert.equal(classifyResolution(row({ kind: "MENU", menu: menu() })).menu.identity, null, "publicacao antiga");
  const withoutKey = menu();
  delete withoutKey.identity;
  for (const bad of [
    withoutKey,
    menu({ identity: { profile: null, cover: null } }),
    menu({ identity: { ...identity, extra: 1 } }),
    menu({ identity: { ...identity, profile: { ...identity.profile, version: "ABCDEF0123456789" } } }),
    menu({ identity: { ...identity, profile: { ...identity.profile, version: "abc" } } }),
    menu({ identity: { ...identity, profile: { ...identity.profile, assetId: "x" } } }),
    menu({ identity: { ...identity, profile: { version: "0123456789abcdef", framing: { focusX: 2, focusY: 0, zoom: 1 } } } }),
    menu({ identity: { ...identity, cover: { version: "0123456789abcdef", framing: { focusX: 0.5, focusY: 0.5, zoom: 0.5 } } } }),
    menu({ identity: { ...identity, cover: { version: "0123456789abcdef", framing, path: "org/asset/master.webp" } } }),
  ]) assert.deepEqual(classifyResolution(row({ kind: "MENU", menu: bad })), { kind: "ERROR" }, JSON.stringify(bad.identity ?? "sem chave").slice(0, 80));
});

// ===== 08F.1: "Avaliar no Google" na pagina publica =====
const reviewUrl = "https://g.page/r/CQ6Nn3-3uKAmEBM/review";
const googleButton = { type: "GOOGLE_REVIEW", title: null, url: reviewUrl };

test("08F.1 resolvedor: Google valido somente sem titulo e com link oficial", () => {
  const withGoogle = menu({ buttons: [googleButton, ...menu().buttons] });
  assert.deepEqual(classifyResolution(row({ kind: "MENU", menu: withGoogle })), { kind: "MENU", menu: withGoogle });
  for (const bad of [
    { ...googleButton, title: "Avaliar no Google" },
    { ...googleButton, url: "https://www.google.com/search?q=cafe" },
    { ...googleButton, url: "http://g.page/r/CQ6Nn3-3uKAmEBM/review" },
    { type: "WEBSITE", title: null, url: "https://a.example.com/" },
  ]) assert.deepEqual(classifyResolution(row({ kind: "MENU", menu: menu({ buttons: [bad] }) })), { kind: "ERROR" }, JSON.stringify(bad));
});

test("08F.1 + Chegada: o Google e a acao-heroi no topo, com G, rotulo padronizado e estrelas em contorno", () => {
  const { html, csp } = renderMenuPage(publicMenuPage(code, menu({ buttons: [googleButton, ...menu().buttons] })));
  assert.ok(html.includes('<ul class="links"><li class="heroi g"><a class="tile" data-tipo="GOOGLE_REVIEW" href="https://g.page/r/CQ6Nn3-3uKAmEBM/review" rel="noopener noreferrer nofollow" referrerpolicy="no-referrer"><span class="ico">'),
    "Google primeiro, como acao-heroi");
  assert.ok(html.includes('<span class="label">Avaliar no Google<span class="stars">'));
  assert.equal((html.match(/class="heroi/g) ?? []).length, 1);
  assert.equal((html.match(/<li class="atalho/g) ?? []).length, 2, "demais botoes como atalhos");
  assert.match(html, /<span class="ico"><svg aria-hidden="true" focusable="false" viewBox="0 0 24 24"[^>]*><path fill="currentColor" d="M12\.48 10\.92/, "simbolo G");
  const css = styles(html)[0];
  assert.ok(css.includes(".links .heroi,.links .item{grid-column:1/-1}"), "ocupa a largura toda");
  assert.ok(css.includes(".heroi .tile{align-items:center;padding:.875rem .875rem .875rem 1rem;min-height:4.75rem;border-radius:1.375rem;background:var(--accent);color:var(--on-accent);"),
    "acento do lugar (Cobalt ate a etapa 4)");
  assertCsp(html, csp);
  assert.ok(!forbidden.test(semScript(html)));
  // Sem Google: o 1o botao e o heroi, sem estrelas.
  const plain = renderMenuPage(publicMenuPage(code, menu())).html;
  assert.ok(plain.includes('<ul class="links"><li class="heroi"><a class="tile"') && !plain.includes('class="stars"') && !plain.includes("heroi g"));
});

test("Chegada etapa 2: identidade da plataforma pelo host do link (somente apresentacao)", () => {
  const cases = { "https://wa.me/5511999999999": "whatsapp", "https://api.whatsapp.com/send?phone=55": "whatsapp", "https://www.instagram.com/cafe/": "instagram",
    "https://m.facebook.com/cafe": "facebook", "https://www.tiktok.com/@cafe": "tiktok", "https://youtu.be/abc": "youtube", "https://www.linkedin.com/company/x": "linkedin",
    "https://maps.app.goo.gl/abc": "maps", "https://www.google.com/maps/place/Cafe": "maps", "https://www.google.com/search?q=cafe": null,
    "https://instagram.com.evil.example/": null, "https://evilinstagram.com/": null, "http://wa.me/55": null, "nao-e-url": null };
  for (const [url, brand] of Object.entries(cases)) assert.equal(menuBrandOf(url), brand, url);
  const { html, csp } = renderMenuPage(publicMenuPage(code, menu({ buttons: [
    { type: "WEBSITE", title: "Fale conosco", url: "https://wa.me/5511999999999" },
    { type: "WEBSITE", title: "Instagram", url: "https://www.instagram.com/cafe/" },
    { type: "FOOD_MENU", title: "Cardapio", url: "https://www.instagram.com/cardapio/" }] })));
  assert.ok(html.includes('<li class="heroi"><a class="tile" data-tipo="WEBSITE" data-marca="whatsapp" href="https://wa.me/5511999999999"'));
  assert.ok(html.includes('data-tipo="WEBSITE" data-marca="instagram"'));
  assert.ok(html.includes('<a class="tile" data-tipo="FOOD_MENU" href="https://www.instagram.com/cardapio/"'), "marca so para links de site; o tipo publicado manda");
  assert.ok(html.includes('<span class="label">Fale conosco</span>'), "rotulo publicado inalterado");
  assertCsp(html, csp);
  assert.ok(!forbidden.test(semScript(html)));
});

test("Chegada etapa 2: microinteracoes somente em CSS, desligadas com reduced-motion", () => {
  const css = styles(renderMenuPage(publicMenuPage(code, menu())).html)[0];
  assert.ok(css.includes(".tile:active{transform:scale(.98);transition-duration:.1s}"), "toque discreto");
  assert.ok(css.includes(".tile:is(:active,.toca) .ico svg{animation:leve .4s var(--ease)}"), "gesto discreto do icone no toque (sem hover)");
  assert.ok(css.includes("@media (hover:hover) and (pointer:fine){.atalho .tile:hover{"), "hover somente com mouse (nao gruda no celular)");
  assert.ok(css.includes(".onda-toque{") && css.includes(".saindo .folha{"), "onda do toque e saida");
  assert.ok(css.includes("@property --ang{") && css.includes(".heroi .tile:focus-visible::before{opacity:1;animation:giro 3s linear infinite}"), "borda de luz do heroi so no foco/mouse");
  assert.ok(!/@keyframes (talher|folhear|globo|salto|pulso|estrela|onda)\{/.test(css), "sem gestos exagerados nem animacoes automaticas apos a chegada");
  assert.ok(css.includes(".heroi .tile:is(:active,.toca,:focus-visible) .stars svg{fill:currentColor}"), "estrelas preenchem no toque e no foco");
  assert.ok(css.includes(".light{--selo:#030407;--selo-ink:#FFFFFF}.dark{--selo:#F5F5F2;--selo-ink:#030407}")
    && css.includes(".tile .ico{border-radius:50%;overflow:hidden}")
    && css.includes(".atalho .tile .ico,.item .tile .ico,.atalho .tile:is(:hover,.toca) .ico,.item .tile:is(:hover,.toca) .ico{background:var(--selo);color:var(--selo-ink)}"),
    "todos os icones em selo circular preto e branco por tema (logos nao destoam)");
  assert.ok(!/#25D366|#1877F2|#0A66C2|#FF0000/.test(css), "sem as cores das plataformas");
  assert.ok(css.includes(".heroi .tile[data-tipo=GOOGLE_REVIEW]{--accent:#D4FF24;--on-accent:#030407}"), "Avaliar no Google em Acid Lime");
  assert.ok(!css.includes("body::after{"), "sem anel automatico na chegada");
  assert.ok(css.endsWith("@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}"));
});

test("Chegada etapa 4: trio CONGELADO na publicacao vira tokens por resposta (hash na CSP); nada e recalculado", () => {
  const accent = { color: "#572F19", onColor: "#FFFFFF", inkColor: "#AE5E32" };
  const colored = renderMenuPage(publicMenuPage(code, menu({ theme: "DARK", accent })));
  const blocks = styles(colored.html);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[1], "body.dark{--accent:#572F19;--on-accent:#FFFFFF;--accent-ink:#AE5E32;--focus:#AE5E32}", "exatamente o trio publicado");
  assertCsp(colored.html, colored.csp);
  assert.ok(!forbidden.test(semScript(colored.html)));
  for (const bad of [null, undefined, { color: "#572F19" }, { ...accent, color: "red" }, { color: "#E8C517", onColor: "#FFFFFF", inkColor: "#947E0F" }]) {
    assert.equal(styles(renderMenuPage(publicMenuPage(code, menu({ accent: bad }))).html).length, 1, JSON.stringify(bad));
  }
  const css = styles(colored.html)[0];
  assert.ok(css.includes(".light{--bg:#F7F7F4") && css.includes("--accent:#1558C9"), "Cobalt continua o padrao (publicacoes antigas)");
  assert.ok(css.includes(".palco.vazio{") && css.includes("radial-gradient(90% 70% at 85% 5%,var(--accent) 0"), "aurora sem capa na cor do menu");
});

test("Chegada etapa 4: resolvedor aceita o trio da publicacao e recusa desvios (C8)", () => {
  const accent = { color: "#D2232A", onColor: "#FFFFFF", inkColor: "#D2232A" };
  const base = { name: "Café", description: null, theme: "LIGHT", buttons: [{ type: "WEBSITE", title: "Site", url: "https://cafe.example.com/" }], identity: null };
  assert.deepEqual(readPublicMenu({ ...base, accent }).accent, accent);
  assert.equal(readPublicMenu({ ...base, accent: null }).accent, null);
  assert.equal(readPublicMenu(base).accent, undefined, "contrato anterior (sem a chave) ainda lido: Cobalt");
  for (const bad of [{ ...accent, inkColor: "#F7F7F4" }, { color: "#D2232A" }, "#D2232A", { ...accent, extra: true }]) {
    assert.equal(readPublicMenu({ ...base, accent: bad }), null, JSON.stringify(bad));
  }
});
