import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { normalizeWifiNetwork, serializeWifiQr, wifiQrMatrix, WifiValidationError } from "../src/lib/nfc/wifi.ts";
import { parsePixKeyring } from "../src/lib/nfc/pix-keyring.ts";
import { openWifiNetwork, sealWifiNetwork, wifiRecordContext } from "../src/lib/nfc/wifi-record.ts";
import { openPixRecipient, pixRecordContext } from "../src/lib/nfc/pix-record.ts";

// 08F.3: contrato puro do Wi-Fi Inteligente (dados FICTICIOS).
const field = (fn) => { try { fn(); } catch (error) { return error instanceof WifiValidationError ? error.field : "other"; } return null; };

test("08F.3 rede com senha: SSID e senha preservados exatamente (sem trim), limites WPA", () => {
  assert.deepEqual(normalizeWifiNetwork({ security: "WPA", ssid: " Café Visitantes ", password: "senha com espaco;:" }),
    { security: "WPA", ssid: " Café Visitantes ", password: "senha com espaco;:" });
  assert.equal(normalizeWifiNetwork({ security: "WPA", ssid: "x", password: "12345678" }).password, "12345678");
  assert.equal(normalizeWifiNetwork({ security: "WPA", ssid: "x", password: "a".repeat(63) }).password.length, 63);
  assert.equal(normalizeWifiNetwork({ security: "WPA", ssid: "x", password: "aB".repeat(32) }).password.length, 64, "64 caracteres hexadecimais");
  for (const password of ["1234567", "a".repeat(65), "z".repeat(64), "senhação!!", "tab\tsenha1", "", null, 12345678])
    assert.equal(field(() => normalizeWifiNetwork({ security: "WPA", ssid: "x", password })), "password", String(password));
});

test("08F.3 rede aberta: sem senha; senha informada e recusada", () => {
  assert.deepEqual(normalizeWifiNetwork({ security: "OPEN", ssid: "Livre", password: null }), { security: "OPEN", ssid: "Livre", password: null });
  assert.deepEqual(normalizeWifiNetwork({ security: "OPEN", ssid: "Livre", password: "" }), { security: "OPEN", ssid: "Livre", password: null });
  assert.equal(field(() => normalizeWifiNetwork({ security: "OPEN", ssid: "Livre", password: "12345678" })), "password");
});

test("08F.3 SSID: 1 a 32 bytes UTF-8, sem controles; tipos fora da lista e campos extras recusados", () => {
  assert.equal(normalizeWifiNetwork({ security: "OPEN", ssid: "a".repeat(32), password: null }).ssid.length, 32);
  assert.equal(normalizeWifiNetwork({ security: "OPEN", ssid: "ção".repeat(5), password: null }).ssid, "ção".repeat(5), "25 bytes");
  for (const ssid of ["", "a".repeat(33), "é".repeat(17), "linha\nnova", "nulo\u0000", "   ", 5, null])
    assert.equal(field(() => normalizeWifiNetwork({ security: "OPEN", ssid, password: null })), "ssid", JSON.stringify(ssid));
  for (const security of ["WEP", "WPA3", "nopass", "", undefined])
    assert.equal(field(() => normalizeWifiNetwork({ security, ssid: "x", password: "12345678" })), "security");
  assert.equal(field(() => normalizeWifiNetwork({ security: "WPA", ssid: "x", password: "12345678", hidden: true })), "network");
  assert.equal(field(() => normalizeWifiNetwork("WIFI:T:WPA;S:x;;")), "network");
});

test("08F.3 erros nunca carregam SSID nem senha", () => {
  try { normalizeWifiNetwork({ security: "WPA", ssid: "RedeSecreta", password: "curta" }); } catch (error) {
    assert.ok(!String(error.message).includes("RedeSecreta") && !String(error.message).includes("curta"));
  }
});

test("08F.3 QR Wi-Fi: formato WIFI: com escape de \\ ; , : \" no SSID e na senha", () => {
  assert.equal(serializeWifiQr({ security: "WPA", ssid: "Café", password: "12345678" }), "WIFI:T:WPA;S:Café;P:12345678;;");
  assert.equal(serializeWifiQr({ security: "OPEN", ssid: "Livre", password: null }), "WIFI:T:nopass;S:Livre;;");
  assert.equal(serializeWifiQr({ security: "WPA", ssid: 'a;b,c:d"e\\f', password: 'p;w,d:"\\ 1' }),
    'WIFI:T:WPA;S:a\\;b\\,c\\:d\\"e\\\\f;P:p\\;w\\,d\\:\\"\\\\ 1;;');
  assert.throws(() => serializeWifiQr({ security: "WPA", ssid: "x", password: "curta" }), WifiValidationError, "valida antes de serializar");
});

test("08F.3 matriz do QR: deterministica, caminho de modulos, bytes UTF-8 (acentos mudam o QR)", () => {
  const network = { security: "WPA", ssid: "Café Visitantes", password: "bem-vindo-2026" };
  const a = wifiQrMatrix(network);
  assert.deepEqual(a, wifiQrMatrix(network));
  assert.ok(Number.isInteger(a.size) && a.size >= 21 && (a.size - 17) % 4 === 0);
  assert.match(a.d, /^(?:M\d{1,3} \d{1,3}h1v1h-1z)+$/);
  assert.notDeepEqual(wifiQrMatrix({ ...network, ssid: "Cafe Visitantes" }), a);
});

test("08F.3 lacre da rede: cifrado, vinculado a empresa, unidade, revisao e FINALIDADE (separada do Pix)", () => {
  const ring = parsePixKeyring(JSON.stringify({ version: 1, environment: "local", activeKeyId: "k1", keys: [{ id: "k1", key: randomBytes(32).toString("base64url") }] }));
  const ids = { organizationId: "11111111-1111-4111-8111-111111111111", locationId: "22222222-2222-4222-8222-222222222222" };
  const network = { security: "WPA", ssid: "RedeFicticia", password: "SenhaFicticia1" };
  const context = wifiRecordContext(ring, { ...ids, revision: 2 });
  assert.equal(context.purpose, "wifi-data");
  const envelope = sealWifiNetwork(ring, context, network);
  assert.ok(!JSON.stringify(envelope).includes("RedeFicticia") && !JSON.stringify(envelope).includes("SenhaFicticia1"));
  assert.deepEqual(openWifiNetwork(ring, context, "WPA", envelope), network);
  assert.throws(() => openWifiNetwork(ring, { ...context, revision: 3 }, "WPA", envelope), "revisao errada");
  assert.throws(() => openWifiNetwork(ring, context, "OPEN", envelope), "perfil em claro precisa bater com o cifrado");
  assert.throws(() => openPixRecipient(ring, pixRecordContext(ring, { ...ids, revision: 2 }), "EMAIL", envelope), "envelope do Wi-Fi nao abre como Pix");
  assert.throws(() => sealWifiNetwork(ring, context, { ...network, password: "curta" }), "valida antes de cifrar");
});
