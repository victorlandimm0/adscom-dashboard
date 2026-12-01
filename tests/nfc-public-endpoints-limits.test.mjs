import test from "node:test";
import assert from "node:assert/strict";
import { handlePixRequest } from "../src/lib/nfc/public-pix-endpoint.ts";
import { handleWifiRequest } from "../src/lib/nfc/public-wifi-endpoint.ts";

// Limite por cliente dos endpoints POST de Pix e Wi-Fi (01/12/2026): o endereço só vale com proxy confiável.
const ENV = ["NFC_TRUST_FORWARDED_FOR", "NFC_TRUSTED_PROXY_HOPS"];
const saved = Object.fromEntries(ENV.map(key => [key, process.env[key]]));
const restore = () => { for (const key of ENV) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; } };
const request = (code, path, body, forwarded) => new Request(`http://placa.test/p/${code}/${path}`, { method: "POST", body: JSON.stringify(body),
  headers: { host: "placa.test", origin: "http://placa.test", "content-type": "application/json", "sec-fetch-site": "same-origin", ...(forwarded ? { "x-forwarded-for": forwarded } : {}) } });
const pixBody = { valor: "", versao: "0123456789abcdef" };
const wifiBody = { versao: "0123456789abcdef" };
const none = { resolve: async () => null, now: () => 1 }; // 404 = passou pelo limite; 429 = foi limitado
const cases = [
  ["Pix", handlePixRequest, "pix", pixBody, ["AaaaaaaaaaaaaaaaaaaaaA", "AaaaaaaaaaaaaaaaaaaaaQ", "AaaaaaaaaaaaaaaaaaaaAg"]],
  ["Wi-Fi", handleWifiRequest, "wifi", wifiBody, ["BbbbbbbbbbbbbbbbbbbbbA", "BbbbbbbbbbbbbbbbbbbbbQ", "Bbbbbbbbbbbbbbbbbbbbbg"]],
];

for (const [name, handle, path, body, codes] of cases) {
  test(`${name}: sem proxy confiável não há balde único compartilhado por todos os visitantes`, async () => {
    restore();
    delete process.env.NFC_TRUST_FORWARDED_FOR;
    const statuses = [];
    // 40 visitantes diferentes (cabeçalhos distintos, até forjados) na mesma placa, no mesmo instante.
    for (let i = 0; i < 40; i++) statuses.push((await handle(request(codes[0], path, body, `198.51.100.${i}`), codes[0], none)).status);
    assert.deepEqual([...new Set(statuses)], [404], "nenhum 429: valem só placa (60) e global");
    restore();
  });

  test(`${name}: com proxy confiável o cliente que inunda é limitado e os outros seguem normais`, async () => {
    restore();
    process.env.NFC_TRUST_FORWARDED_FOR = "1";
    const flood = [];
    for (let i = 0; i < 14; i++) flood.push((await handle(request(codes[1], path, body, "203.0.113.5"), codes[1], none)).status);
    assert.deepEqual(flood.slice(0, 12), Array(12).fill(404));
    assert.deepEqual(flood.slice(12), [429, 429]);
    const other = await handle(request(codes[1], path, body, "203.0.113.6"), codes[1], none);
    assert.equal(other.status, 404, "outro cliente não é afetado");
    const limited = await handle(request(codes[1], path, body, "203.0.113.5"), codes[1], none);
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) >= 1);
    restore();
  });

  test(`${name}: forjar a primeira entrada de X-Forwarded-For não escapa do limite por cliente`, async () => {
    restore();
    process.env.NFC_TRUST_FORWARDED_FOR = "1";
    const statuses = [];
    // O proxy confiável acrescenta o endereço real no FIM; o cliente varia só a primeira entrada.
    for (let i = 0; i < 14; i++) statuses.push((await handle(request(codes[2], path, body, `9.9.9.${i}, 203.0.113.77`), codes[2], none)).status);
    assert.deepEqual(statuses.slice(12), [429, 429]);
    restore();
  });
}
