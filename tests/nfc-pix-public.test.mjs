import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { parsePixKeyring } from "../src/lib/nfc/pix-keyring.ts";
import { pixRecordContext, sealPixRecipient } from "../src/lib/nfc/pix-record.ts";
import { buildPixCharge, createRateLimiter, pixPanel, pixVersionTag, resolvePublicPix } from "../src/lib/nfc/public-pix.ts";
import { handlePixRequest } from "../src/lib/nfc/public-pix-endpoint.ts";
import { buildResolverResponse } from "../src/lib/nfc/public-resolver-response.ts";
import { serializePixBrCode } from "../src/lib/nfc/pix.ts";

// 08F.2: Pix publico (dados FICTICIOS).
const code = "AbCdEfGhIjKlMnOpQrStUA";
const ring = parsePixKeyring(JSON.stringify({ version: 1, environment: "local", activeKeyId: "k1", keys: [{ id: "k1", key: randomBytes(32).toString("base64url") }] }));
const ids = { organization: "11111111-1111-4111-8111-111111111111", location: "22222222-2222-4222-8222-222222222222", version: "33333333-3333-4333-8333-333333333333" };
const recipient = { keyType: "EMAIL", key: "pix@exemplo.com.br", merchantName: "Cafe <Teste> & Cia", merchantCity: "SAO PAULO" };
const envelope = sealPixRecipient(ring, pixRecordContext(ring, { organizationId: ids.organization, locationId: ids.location, revision: 2 }), recipient);
const row = (over = {}) => ({ executor: "nfc_resolver_executor", pix: { version: ids.version, organization: ids.organization, location: ids.location,
  revision: 2, keyType: "EMAIL", envelope, ...over } });

test("08F.2 resolucao publica: somente publicado e decifravel; falhas nunca expoem dados", async () => {
  const pix = await resolvePublicPix(code, async () => row(), ring);
  assert.deepEqual(pix, { tag: pixVersionTag(ids.version), recipient });
  assert.match(pix.tag, /^[0-9a-f]{16}$/);
  assert.ok(!pix.tag.includes(ids.version.slice(0, 8)), "marca nao revela o identificador");
  assert.equal(await resolvePublicPix(code, async () => ({ executor: "nfc_resolver_executor", pix: null }), ring), null, "sem Pix publicado");
  assert.equal(await resolvePublicPix(code, async () => row({ revision: 3 }), ring), null, "AAD divergente: oculto");
  assert.equal(await resolvePublicPix(code, async () => row({ keyType: "CPF" }), ring), null, "tipo divergente: oculto");
  assert.equal(await resolvePublicPix(code, async () => row(), null), null, "sem chaveiro: oculto");
  assert.equal(await resolvePublicPix(code, async () => ({ ...row(), executor: "postgres" }), ring), "ERROR", "credencial privilegiada recusada");
  assert.equal(await resolvePublicPix(code, async () => { throw new Error("db"); }, ring), "ERROR");
  assert.equal(await resolvePublicPix("curto", async () => row(), ring), null, "codigo malformado nao consulta");
});

test("08F.2 cobranca: BR Code do perfil estatico e QR da MESMA geracao; valor opcional em centavos", () => {
  const sem = buildPixCharge(recipient, "");
  assert.equal(sem.payload, serializePixBrCode(recipient, null));
  assert.ok(!sem.payload.includes("5404"), "sem campo 54");
  assert.equal(sem.amountLabel, null);
  const com = buildPixCharge(recipient, "1234,5");
  assert.equal(com.payload, serializePixBrCode(recipient, 123450));
  assert.ok(com.payload.includes("54071234.50"));
  assert.equal(com.amountLabel, "R$ 1.234,50");
  assert.notEqual(com.qr.d, sem.qr.d);
  for (const bad of ["0", "1,234", "100000", "1e3", "-1", "12.345,00", "R$ 1"]) assert.throws(() => buildPixCharge(recipient, bad), String(bad));
});

test("08F.2 painel publico: dados escapados, sem identificadores internos, CSP com connect-src so com Pix", () => {
  const panel = pixPanel(code, { tag: "0123456789abcdef", recipient });
  const response = buildResolverResponse({ kind: "MENU", menu: { name: "Cafe", description: null, theme: "LIGHT", identity: null,
    buttons: [{ type: "WEBSITE", title: "Site", url: "https://cafe.example.com/" }] } }, "GET", code, [panel]);
  const csp = response.headers.get("content-security-policy");
  assert.match(csp, /script-src 'nonce-[A-Za-z0-9+/=]{22,}'; connect-src 'self'; base-uri/);
  assert.ok(!/unsafe|blob:|http/.test(csp));
  return response.text().then(html => {
    assert.ok(html.includes("Cafe &lt;Teste&gt; &amp; Cia") && !html.includes("<Teste>"));
    assert.ok(html.includes(`data-pix="/p/${code}/pix" data-pix-versao="0123456789abcdef"`));
    assert.ok(html.includes('data-copiar="pix@exemplo.com.br"') && html.includes("Chave Pix (E-mail)"));
    assert.ok(html.includes('<button type="button" class="btn pri" data-pix-copiar disabled'), "Copia e Cola so depois da geracao");
    assert.ok(!html.includes(ids.version) && !html.includes(ids.location) && !html.includes(ids.organization));
    assert.ok(!html.includes("000201"), "nenhum payload no HTML (gerado sob demanda no servidor)");
    assert.ok(html.includes('<label for="pix-valor">') && html.includes('aria-describedby="pix-ajuda"'));
  });
});

const post = (body, headers = {}) => new Request(`http://placa.test/p/${code}/pix`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body),
  headers: { host: "placa.test", origin: "http://placa.test", "content-type": "application/json", "sec-fetch-site": "same-origin", ...headers } });
const ok = { resolve: async () => ({ tag: "0123456789abcdef", recipient }) };

test("08F.2 endpoint: gera da versao vigente, mesma origem, JSON pequeno, sem cache", async () => {
  const response = await handlePixRequest(post({ valor: "12,50", versao: "0123456789abcdef" }), code, { ...ok, now: () => 1 });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  const body = await response.json();
  assert.equal(body.payload, serializePixBrCode(recipient, 1250));
  assert.equal(body.valor, "R$ 12,50");
  assert.match(body.qr.d, /^(?:M\d{1,3} \d{1,3}h1v1h-1z)+$/);
  const status = async (request, deps = ok) => (await handlePixRequest(request, code, { ...deps, now: () => 1 })).status;
  assert.equal(await status(post({ valor: "", versao: "0123456789abcdef" }, { origin: "https://evil.example" })), 403, "outra origem");
  assert.equal(await status(post({ valor: "", versao: "0123456789abcdef" }, { origin: "" })), 403, "sem origem");
  assert.equal(await status(post({ valor: "", versao: "0123456789abcdef" }, { "sec-fetch-site": "cross-site" })), 403);
  assert.equal(await status(post({ valor: "", versao: "0123456789abcdef" }, { "content-type": "text/plain" })), 415, "formulario simples recusado");
  assert.equal(await status(post("x".repeat(300))), 413);
  assert.equal(await status(post({ valor: "", versao: "0123456789abcdef", chave: "x" })), 400, "campos extras");
  assert.equal(await status(post({ valor: 12, versao: "0123456789abcdef" })), 400);
  assert.equal(await status(post({ valor: "1,234", versao: "0123456789abcdef" })), 422);
  assert.equal(await status(post({ valor: "", versao: "fedcba9876543210" })), 409, "publicacao nova: painel pede recarga");
  assert.equal(await status(post({ valor: "", versao: "0123456789abcdef" }), { resolve: async () => null }), 404, "despublicado ou bloqueado");
  assert.equal(await status(post({ valor: "", versao: "0123456789abcdef" }), { resolve: async () => "ERROR" }), 503);
  assert.equal((await handlePixRequest(post({ valor: "", versao: "0123456789abcdef" }), "x", ok)).status, 404);
});

test("08F.2 limite de taxa por balde de fichas", () => {
  const limit = createRateLimiter({ capacity: 3, refillPerSecond: 1 });
  assert.deepEqual([1, 2, 3, 4].map(() => limit("a", 0).allowed), [true, true, true, false]);
  assert.equal(limit("a", 0).retryAfter, 1);
  assert.equal(limit("b", 0).allowed, true, "chaves independentes");
  assert.equal(limit("a", 1000).allowed, true, "repoe com o tempo");
  const small = createRateLimiter({ capacity: 1, refillPerSecond: 1, maxKeys: 2 });
  small("x", 0); small("y", 0); small("z", 0);
  assert.equal(small("x", 0).allowed, true, "mapa podado (nao cresce sem limite)");
});
