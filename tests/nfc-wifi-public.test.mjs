import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { parsePixKeyring } from "../src/lib/nfc/pix-keyring.ts";
import { sealWifiNetwork, wifiRecordContext } from "../src/lib/nfc/wifi-record.ts";
import { resolvePublicWifi, wifiPanel, wifiVersionTag } from "../src/lib/nfc/public-wifi.ts";
import { handleWifiRequest } from "../src/lib/nfc/public-wifi-endpoint.ts";
import { buildResolverResponse } from "../src/lib/nfc/public-resolver-response.ts";
import { serializeWifiQr, wifiQrMatrix } from "../src/lib/nfc/wifi.ts";

// 08F.3: Wi-Fi publico (dados FICTICIOS).
const code = "AbCdEfGhIjKlMnOpQrStUA";
const ring = parsePixKeyring(JSON.stringify({ version: 1, environment: "local", activeKeyId: "k1", keys: [{ id: "k1", key: randomBytes(32).toString("base64url") }] }));
const ids = { organization: "11111111-1111-4111-8111-111111111111", location: "22222222-2222-4222-8222-222222222222", version: "33333333-3333-4333-8333-333333333333" };
const network = { security: "WPA", ssid: "Cafe <Visitantes>", password: "SenhaFicticia;1" };
const envelope = sealWifiNetwork(ring, wifiRecordContext(ring, { organizationId: ids.organization, locationId: ids.location, revision: 2 }), network);
const row = (over = {}) => ({ executor: "nfc_resolver_executor", wifi: { version: ids.version, organization: ids.organization, location: ids.location,
  revision: 2, security: "WPA", envelope, ...over } });

test("08F.3 resolucao publica: somente publicado e decifravel; falhas nunca expoem dados", async () => {
  const wifi = await resolvePublicWifi(code, async () => row(), ring);
  assert.deepEqual(wifi, { tag: wifiVersionTag(ids.version), network });
  assert.match(wifi.tag, /^[0-9a-f]{16}$/);
  assert.notEqual(wifi.tag, (await import("../src/lib/nfc/public-pix.ts")).pixVersionTag(ids.version), "marca propria do Wi-Fi");
  assert.equal(await resolvePublicWifi(code, async () => ({ executor: "nfc_resolver_executor", wifi: null }), ring), null);
  assert.equal(await resolvePublicWifi(code, async () => row({ revision: 3 }), ring), null, "AAD divergente: oculto");
  assert.equal(await resolvePublicWifi(code, async () => row({ security: "OPEN" }), ring), null, "perfil divergente: oculto");
  assert.equal(await resolvePublicWifi(code, async () => row(), null), null, "sem chaveiro: oculto");
  assert.equal(await resolvePublicWifi(code, async () => ({ ...row(), executor: "postgres" }), ring), "ERROR", "credencial privilegiada recusada");
  assert.equal(await resolvePublicWifi(code, async () => { throw new Error("db"); }, ring), "ERROR");
  assert.equal(await resolvePublicWifi("curto", async () => row(), ring), null, "codigo malformado nao consulta");
});

test("08F.3 painel publico: NENHUM dado da rede no HTML; CSP com connect-src", async () => {
  const panel = wifiPanel(code, { tag: "0123456789abcdef", network });
  const response = buildResolverResponse({ kind: "MENU", menu: { name: "Cafe", description: null, theme: "LIGHT", identity: null,
    buttons: [{ type: "WEBSITE", title: "Site", url: "https://cafe.example.com/" }] } }, "GET", code, [panel]);
  const csp = response.headers.get("content-security-policy");
  assert.match(csp, /script-src 'nonce-[A-Za-z0-9+/=]{22,}'; connect-src 'self'; base-uri/);
  const html = await response.text();
  for (const secret of ["Visitantes", "SenhaFicticia", "WIFI:"]) assert.ok(!html.includes(secret), `sem ${secret} no HTML`);
  assert.ok(html.includes(`data-wifi="/p/${code}/wifi" data-wifi-versao="0123456789abcdef"`));
  assert.ok(html.includes('id="painel-wifi"') && html.includes("Wi-Fi"));
  assert.ok(html.includes("data-wifi-copiar disabled"), "copiar so depois da entrega");
  assert.ok(!html.includes(ids.version) && !html.includes(ids.location));
});

const post = (body, headers = {}) => new Request(`http://placa.test/p/${code}/wifi`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body),
  headers: { host: "placa.test", origin: "http://placa.test", "content-type": "application/json", "sec-fetch-site": "same-origin", ...headers } });
const ok = { resolve: async () => ({ tag: "0123456789abcdef", network }) };

test("08F.3 endpoint: entrega SSID, senha e QR da versao vigente; mesma origem; sem cache", async () => {
  const response = await handleWifiRequest(post({ versao: "0123456789abcdef" }), code, { ...ok, now: () => 1 });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  const body = await response.json();
  assert.deepEqual(Object.keys(body).sort(), ["perfil", "qr", "rede", "senha"]);
  assert.equal(body.rede, network.ssid);
  assert.equal(body.senha, network.password);
  assert.equal(body.perfil, "Com senha");
  assert.deepEqual(body.qr, wifiQrMatrix(network));
  assert.ok(!JSON.stringify(body).includes(serializeWifiQr(network)), "payload do QR nao e enviado em texto");
  const open = await (await handleWifiRequest(post({ versao: "0123456789abcdef" }), code,
    { resolve: async () => ({ tag: "0123456789abcdef", network: { security: "OPEN", ssid: "Livre", password: null } }), now: () => 1 })).json();
  assert.equal(open.senha, null);
  assert.equal(open.perfil, "Aberta");
  const status = async (request, deps = ok) => (await handleWifiRequest(request, code, { ...deps, now: () => 1 })).status;
  assert.equal(await status(post({ versao: "0123456789abcdef" }, { origin: "https://evil.example" })), 403, "outra origem");
  assert.equal(await status(post({ versao: "0123456789abcdef" }, { origin: "" })), 403, "sem origem");
  assert.equal(await status(post({ versao: "0123456789abcdef" }, { "sec-fetch-site": "cross-site" })), 403);
  assert.equal(await status(post({ versao: "0123456789abcdef" }, { "content-type": "text/plain" })), 415);
  assert.equal(await status(post("x".repeat(300))), 413);
  assert.equal(await status(post({ versao: "0123456789abcdef", rede: "x" })), 400, "campos extras");
  assert.equal(await status(post({ versao: 1 })), 400);
  assert.equal(await status(post({ versao: "fedcba9876543210" })), 409, "publicacao nova: painel pede recarga");
  assert.equal(await status(post({ versao: "0123456789abcdef" }), { resolve: async () => null }), 404, "despublicado ou bloqueado");
  assert.equal(await status(post({ versao: "0123456789abcdef" }), { resolve: async () => "ERROR" }), 503);
  assert.equal((await handleWifiRequest(post({ versao: "0123456789abcdef" }), "x", ok)).status, 404);
});
