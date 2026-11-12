import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { classifyResolution, isPublicCode, resolvePublicCode, resolverExecutorRole, resolverPoolOptions } from "../src/lib/nfc/public-resolver.ts";
import { buildResolverResponse, temporaryErrorBody, unavailableBody, unavailableCsp } from "../src/lib/nfc/public-resolver-response.ts";
import { isHttpsDestination } from "../src/lib/nfc/plate-configuration.ts";

const code = "abcdefghijklmnopqrstuQ";
const row = (decision, executor = resolverExecutorRole) => ({ executor, decision });

test("código público: 22 caracteres Base64URL canônicos", () => {
  for (const ok of [code, "AAAAAAAAAAAAAAAAAAAAAw", "_-_-_-_-_-_-_-_-_-_-_g"]) assert.equal(isPublicCode(ok), true, ok);
  for (const bad of ["", "abc", `${code}A`, "abcdefghijklmnopqrstuB", "abcdefghijklmnopqrst/Q", "abcdefghijklmnopqrst%Q", "../../etc/passwd", null, 1]) {
    assert.equal(isPublicCode(bad), false, String(bad));
  }
});

test("classificação: somente formas exatas; credencial privilegiada recusada", () => {
  assert.deepEqual(classifyResolution(row({ kind: "REDIRECT", url: "https://shop.example.com/a" })), { kind: "REDIRECT", url: "https://shop.example.com/a" });
  assert.deepEqual(classifyResolution(row({ kind: "UNAVAILABLE" })), { kind: "UNAVAILABLE" });
  for (const bad of [row({ kind: "REDIRECT", url: "https://shop.example.com/a" }, "postgres"), row({ kind: "REDIRECT", url: "https://shop.example.com/a" }, "authenticated"),
    row({ kind: "REDIRECT", url: "http://shop.example.com/a" }), row({ kind: "REDIRECT", url: "javascript:alert(1)" }), row({ kind: "REDIRECT", url: "https://x.test/" }),
    row({ kind: "REDIRECT", url: "https://shop.example.com/a", extra: 1 }), row({ kind: "UNAVAILABLE", reason: "BLOCKED" }), row({ kind: "MENU" }), row(null), row("x")]) {
    assert.deepEqual(classifyResolution(bad), { kind: "ERROR" }, JSON.stringify(bad));
  }
});

test("resolução: malformado sem banco; falhas e ausência de configuração viram ERROR (503); sem retentativa", async () => {
  let calls = 0;
  const query = async () => { calls++; return row({ kind: "UNAVAILABLE" }); };
  assert.deepEqual(await resolvePublicCode("../x", query), { kind: "UNAVAILABLE" });
  assert.equal(calls, 0, "Código malformado não consulta o banco");
  assert.deepEqual(await resolvePublicCode(code, query), { kind: "UNAVAILABLE" });
  assert.equal(calls, 1);
  assert.deepEqual(await resolvePublicCode(code, null), { kind: "ERROR" }, "Sem NFC_RESOLVER_DATABASE_URL");
  let attempts = 0;
  for (const failure of [new Error("connection refused"), new Error("timeout exceeded when trying to connect"), new Error("Query read timeout"),
    Object.assign(new Error("too many connections for role"), { code: "53300" }), Object.assign(new Error("canceling statement due to statement timeout"), { code: "57014" })]) {
    assert.deepEqual(await resolvePublicCode(code, async () => { attempts++; throw failure; }), { kind: "ERROR" }, failure.message);
  }
  assert.equal(attempts, 5, "Uma tentativa por requisição");
  assert.deepEqual(resolverPoolOptions, { max: 5, connectionTimeoutMillis: 2000, query_timeout: 1500, idleTimeoutMillis: 10000 });
});

test("respostas: 302/404/503, cabeçalhos de segurança, corpos idênticos, HEAD sem corpo, sem cookies", async () => {
  const common = { "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow", "x-content-type-options": "nosniff" };
  const redirect = buildResolverResponse({ kind: "REDIRECT", url: "https://shop.example.com/a?x=1" }, "GET");
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get("location"), "https://shop.example.com/a?x=1");
  for (const [name, value] of Object.entries(common)) assert.equal(redirect.headers.get(name), value, name);
  for (const method of ["GET", "HEAD"]) {
    const unavailable = buildResolverResponse({ kind: "UNAVAILABLE" }, method);
    const error = buildResolverResponse({ kind: "ERROR" }, method);
    assert.equal(unavailable.status, 404); assert.equal(error.status, 503);
    assert.equal(error.headers.get("retry-after"), "30"); assert.equal(unavailable.headers.get("retry-after"), null);
    for (const response of [unavailable, error]) {
      for (const [name, value] of Object.entries(common)) assert.equal(response.headers.get(name), value, name);
      assert.equal(response.headers.get("content-security-policy"), unavailableCsp);
      assert.equal(response.headers.get("set-cookie"), null);
      assert.equal(response.headers.get("location"), null);
    }
    const body = await unavailable.text();
    assert.equal(body, method === "HEAD" ? "" : unavailableBody);
    assert.equal(await error.text(), method === "HEAD" ? "" : temporaryErrorBody);
    assert.equal(unavailable.headers.get("content-length"), String(Buffer.byteLength(unavailableBody)), "HEAD e GET com o mesmo Content-Length");
  }
  assert.match(unavailableCsp, /^default-src 'none'; style-src 'sha256-[A-Za-z0-9+/]+=*'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'$/);
  assert.ok(!/<script|https?:\/\//i.test(unavailableBody + temporaryErrorBody), "Páginas sem scripts nem recursos externos");
});

test("H8: sufixo final reservado recusado; rótulos intermediários permitidos", () => {
  for (const bad of ["https://loja.test/", "https://a.example/", "https://x.alt/", "https://1.0.0.127.in-addr.arpa/", "https://shop.TEST/"]) assert.equal(isHttpsDestination(bad), false, bad);
  for (const ok of ["https://test.loja.com.br/", "https://example.com/", "https://alt.example.org/", "https://arpa.shop.com/", "https://mytest.com.br/x"]) {
    assert.equal(isHttpsDestination(ok), true, ok);
  }
});

test("estático: resolver sem fetch, DNS ou HTTP de saída e sem logs", () => {
  for (const file of ["src/lib/nfc/public-resolver.ts", "src/lib/nfc/public-resolver-response.ts", "src/app/p/[code]/route.ts"]) {
    const source = readFileSync(file, "utf8");
    assert.doesNotMatch(source, /\bfetch\s*\(|node:dns|node:http|node:https|from "dns"|from "http"|console\./, file);
  }
});
