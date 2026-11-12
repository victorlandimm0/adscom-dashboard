import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { classifyResolution, readPublicMenu } from "../src/lib/nfc/public-resolver.ts";
import { buildResolverResponse, escapeHtml, menuCsp, menuInitial, renderMenuPage } from "../src/lib/nfc/public-resolver-response.ts";

const cp = (...points) => String.fromCodePoint(...points);
const menu = (overrides = {}) => ({ name: "Café Central", description: "Desde 1990", theme: "LIGHT",
  buttons: [{ type: "WEBSITE", title: "Site", url: "https://cafe.example.com/" },
    { type: "SCHEDULING", title: "Reservas", url: "https://agenda.example.com/r?x=1&y=2" }], ...overrides });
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

test("pagina do menu: layout aprovado, escape, sem scripts e CSP pelo hash do CSS", () => {
  const html = renderMenuPage(menu());
  assert.match(html, /^<!doctype html><html lang="pt-BR">/);
  assert.match(html, /<body class="light">/);
  assert.match(html, /<div class="logo" aria-hidden="true">C<\/div><h1>Café Central<\/h1><p class="desc">Desde 1990<\/p>/);
  assert.equal((html.match(/<li><a href=/g) ?? []).length, 2);
  assert.ok(html.includes('href="https://agenda.example.com/r?x=1&amp;y=2" rel="noopener noreferrer nofollow" referrerpolicy="no-referrer"'));
  assert.ok(html.includes("<footer>Powered by ADSCOM</footer>"));
  assert.ok(!/<script|\son[a-z]+=|\sstyle=|<img|<link|<iframe|<form/i.test(html), "sem scripts, handlers, estilos inline, imagens, links ou formularios");
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1];
  assert.ok(menuCsp.includes(`'sha256-${createHash("sha256").update(css, "utf8").digest("base64")}'`), "CSP autoriza exatamente o CSS servido");
  assert.match(menuCsp, /^default-src 'none'; style-src 'sha256-[A-Za-z0-9+/=]+'; img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'$/);
  const dark = renderMenuPage(menu({ theme: "DARK", description: null }));
  assert.match(dark, /<body class="dark">/);
  assert.ok(!dark.includes('class="desc"'), "sem descricao: nada renderizado");
  assert.match(dark, /<meta name="color-scheme" content="dark">/);
});

test("escape de texto e atributo, inicial por grafema", () => {
  assert.equal(escapeHtml(`<a href="x" onclick='y'>&`), "&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;");
  const html = renderMenuPage(menu({ name: "A <b>&</b> \"x\"", buttons: [{ type: "FOOD_MENU", title: "<script>", url: "https://a.example.com/" }] }));
  assert.ok(html.includes("<h1>A &lt;b&gt;&amp;&lt;/b&gt; &quot;x&quot;</h1>") && html.includes("&lt;script&gt;") && !html.includes("<script>"));
  assert.equal(menuInitial("café"), "C");
  assert.equal(menuInitial(`e${cp(0x301)}clair`), `E${cp(0x301)}`);
  assert.equal(menuInitial(`${cp(0x1f355)} Pizza`), cp(0x1f355));
  assert.equal(menuInitial(cp(0x1f468, 0x200d, 0x1f469)), cp(0x1f468, 0x200d, 0x1f469), "sequencia ZWJ inteira");
});

test("resposta HTTP do menu: 200, no-store, sem cookies; GET e HEAD com os mesmos cabecalhos", async () => {
  const get = buildResolverResponse({ kind: "MENU", menu: menu() }, "GET");
  const head = buildResolverResponse({ kind: "MENU", menu: menu() }, "HEAD");
  for (const response of [get, head]) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("content-security-policy"), menuCsp);
    assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(response.headers.get("set-cookie"), null);
    assert.equal(response.headers.get("location"), null);
  }
  assert.deepEqual([...get.headers], [...head.headers]);
  const body = await get.text();
  assert.equal(get.headers.get("content-length"), String(Buffer.byteLength(body, "utf8")));
  assert.equal(await head.text(), "");
});
