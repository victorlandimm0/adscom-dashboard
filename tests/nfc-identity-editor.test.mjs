// M2.0: helpers puros do upload por rota propria (limite de corpo, mesma origem, cabecalhos privados) e da edicao
// da identidade no rascunho (enquadramento preservado, troca de imagem, remocao SO da capa).
import test from "node:test";
import assert from "node:assert/strict";
import { identityImageHeaders, isSameOriginRequest, readLimitedMultipart } from "../src/lib/nfc/identity-http.ts";
import { defaultFraming, effectiveLocationIdentity, framingStyle, framingZoomUiMax, hasEffectiveOverride, identityImpediments, inheritingLocations,
  locationDraft, parseFramingFields, restoreInheritance, withFraming, withImage, withLocationFraming, withLocationImage, withLocationMode, withoutCover }
  from "../src/lib/nfc/menu-identity-editor.ts";

const multipart = (body, headers = {}) => {
  const form = new FormData();
  form.set("kind", "PROFILE");
  form.set("file", new Blob([body]), "x.bin");
  const encoded = new Response(form);
  return { form, encoded, headers };
};

test("corpo multipart: recusa por Content-Length sem ler, por fluxo acima do teto e por tipo; aceita dentro do teto", async () => {
  const small = multipart(new Uint8Array(100));
  const okRequest = new Request("http://h/x", { method: "POST", body: await small.encoded.arrayBuffer(), headers: { "content-type": small.encoded.headers.get("content-type") } });
  const ok = await readLimitedMultipart(okRequest, 10_000);
  assert.equal(ok.ok, true);
  assert.equal(ok.form.get("kind"), "PROFILE");
  assert.equal((ok.form.get("file")).size, 100);

  let pulled = false;
  const declared = new Request("http://h/x", { method: "POST", duplex: "half", headers: { "content-type": "multipart/form-data; boundary=a", "content-length": "20000" },
    // highWaterMark 0: o fluxo so e puxado quando alguem le (sem leitura antecipada na construcao).
    body: new ReadableStream({ pull() { pulled = true; } }, { highWaterMark: 0 }) });
  assert.deepEqual(await readLimitedMultipart(declared, 10_000), { ok: false, status: 413 });
  assert.equal(pulled, false, "nao le o corpo quando o tamanho declarado excede");

  let sent = 0;
  const chunked = new Request("http://h/x", { method: "POST", duplex: "half", headers: { "content-type": "multipart/form-data; boundary=a" },
    body: new ReadableStream({ pull(controller) { sent += 4096; controller.enqueue(new Uint8Array(4096)); if (sent > 1_000_000) controller.close(); } }) });
  assert.deepEqual(await readLimitedMultipart(chunked, 10_000), { ok: false, status: 413 });
  assert.ok(sent < 100_000, `leitura interrompida cedo (${sent} bytes)`);

  const wrongType = new Request("http://h/x", { method: "POST", body: "a=1", headers: { "content-type": "application/x-www-form-urlencoded" } });
  assert.deepEqual(await readLimitedMultipart(wrongType, 10_000), { ok: false, status: 415 });
  const broken = new Request("http://h/x", { method: "POST", body: "lixo", headers: { "content-type": "multipart/form-data; boundary=zzz" } });
  assert.deepEqual(await readLimitedMultipart(broken, 10_000), { ok: false, status: 400 });
});

test("mesma origem: Origin obrigatorio e igual ao host (ou x-forwarded-host); Sec-Fetch-Site cruzado recusado", () => {
  const request = (headers) => new Request("http://127.0.0.1:3106/app/x", { method: "POST", headers });
  assert.equal(isSameOriginRequest(request({ origin: "http://127.0.0.1:3106", host: "127.0.0.1:3106" })), true);
  assert.equal(isSameOriginRequest(request({ origin: "https://app.example.com", host: "interno:3000", "x-forwarded-host": "app.example.com" })), true);
  assert.equal(isSameOriginRequest(request({ host: "127.0.0.1:3106" })), false);
  assert.equal(isSameOriginRequest(request({ origin: "null", host: "127.0.0.1:3106" })), false);
  assert.equal(isSameOriginRequest(request({ origin: "http://evil.example", host: "127.0.0.1:3106" })), false);
  assert.equal(isSameOriginRequest(request({ origin: "http://127.0.0.1:3106", host: "127.0.0.1:3106", "sec-fetch-site": "cross-site" })), false);
});

test("cabecalhos da imagem autenticada: privada, sem cache, sem farejar tipo, sem execucao", () => {
  const headers = identityImageHeaders("webp");
  assert.equal(headers["Content-Type"], "image/webp");
  assert.equal(headers["Cache-Control"], "private, no-store, max-age=0");
  assert.equal(headers["X-Content-Type-Options"], "nosniff");
  assert.equal(headers["Cross-Origin-Resource-Policy"], "same-origin");
  assert.match(headers["Content-Security-Policy"], /default-src 'none'/);
  assert.equal(identityImageHeaders("jpeg")["Content-Type"], "image/jpeg");
});

test("enquadramento: campos do formulario validados; zoom >= 1; teto so de interface preserva valor maior ja salvo", () => {
  assert.deepEqual(parseFramingFields("0.25", "1", "2.5"), { focusX: 0.25, focusY: 1, zoom: 2.5 });
  assert.deepEqual(parseFramingFields("0", "0.5", "1"), { focusX: 0, focusY: 0.5, zoom: 1 });
  for (const [x, y, z] of [["-0.1", "0.5", "1"], ["0.5", "1.01", "1"], ["0.5", "0.5", "0.99"], ["abc", "0.5", "1"], ["0.5", "0.5", "1e3"],
    [null, "0.5", "1"], ["0.5", "0.5", "Infinity"], ["0.12345", "0.5", "1"]]) {
    assert.equal(parseFramingFields(x, y, z), null, `${x},${y},${z}`);
  }
  assert.deepEqual(defaultFraming, { focusX: 0.5, focusY: 0.5, zoom: 1 });
  assert.equal(framingZoomUiMax, 4);
  assert.deepEqual(framingStyle({ focusX: 0.25, focusY: 0.75, zoom: 2 }),
    { objectPosition: "25% 75%", transform: "scale(2)", transformOrigin: "25% 75%" });
});

test("edicao da identidade: troca de imagem reinicia o enquadramento so da parte; capa removivel; foto nunca", () => {
  const profile = { assetId: "5c000000-0000-4000-8000-000000000001", framing: { focusX: 0.2, focusY: 0.3, zoom: 1.5 } };
  const cover = { assetId: "5c000000-0000-4000-8000-000000000002", framing: { focusX: 0.6, focusY: 0.4, zoom: 2 } };
  const identity = { profile, cover };
  const next = withImage(identity, "PROFILE", "5c000000-0000-4000-8000-000000000003");
  assert.deepEqual(next, { profile: { assetId: "5c000000-0000-4000-8000-000000000003", framing: defaultFraming }, cover });
  assert.deepEqual(withImage(identity, "COVER", "5c000000-0000-4000-8000-000000000004").profile, profile, "foto preservada");
  assert.deepEqual(withFraming(identity, "COVER", { focusX: 0, focusY: 1, zoom: 3 }), { profile, cover: { ...cover, framing: { focusX: 0, focusY: 1, zoom: 3 } } });
  assert.equal(withFraming({ profile, cover: null }, "COVER", defaultFraming), null, "sem capa nao ha enquadramento");
  assert.deepEqual(withoutCover(identity), { profile, cover: null });
  assert.equal(withoutCover({ profile, cover: null }), null, "nada a remover");
});

test("M2.1: foto de perfil e impedimento de publicacao; capa nunca impede", () => {
  const image = { assetId: "5c000000-0000-4000-8000-000000000001", framing: defaultFraming };
  assert.deepEqual(identityImpediments({ profile: null, cover: null }), [{ code: "PROFILE_REQUIRED" }]);
  assert.deepEqual(identityImpediments({ profile: null, cover: image }), [{ code: "PROFILE_REQUIRED" }]);
  assert.deepEqual(identityImpediments({ profile: image, cover: null }), []);
});

test("M2.2: substituicoes por unidade - herdar, substituir, ocultar capa, enquadramento e restaurar heranca", () => {
  const photo = { assetId: "5c000000-0000-4000-8000-0000000000a1", framing: { focusX: 0.5, focusY: 0.5, zoom: 1.2 } };
  const cover = { assetId: "5c000000-0000-4000-8000-0000000000a2", framing: { focusX: 0.4, focusY: 0.6, zoom: 1.5 } };
  const L1 = "3c000000-0000-4000-8000-000000000001", L2 = "3c000000-0000-4000-8000-000000000002", L3 = "3c000000-0000-4000-8000-000000000003";
  const identity = { profile: photo, cover, identityRevision: 3, locationIdentityRevision: 2, locations: [
    { locationId: L1, revision: 1, profile: { mode: "REPLACE", image: { assetId: "5c000000-0000-4000-8000-0000000000b1", framing: defaultFraming } }, cover: { mode: "INHERIT" } },
    { locationId: L2, revision: 4, profile: { mode: "INHERIT" }, cover: { mode: "HIDE" } } ] };
  // Unidade sem linha: herda tudo com revisao-base 0.
  assert.deepEqual(locationDraft(identity, L3), { locationId: L3, revision: 0, profile: { mode: "INHERIT" }, cover: { mode: "INHERIT" } });
  assert.equal(locationDraft(identity, L2).revision, 4);
  // Identidade efetiva (rascunho): foto propria/herdada; capa herdada/oculta; o padrao nao muda.
  const e1 = effectiveLocationIdentity(identity, L1), e2 = effectiveLocationIdentity(identity, L2), e3 = effectiveLocationIdentity(identity, L3);
  assert.deepEqual([e1.profileSource, e1.profile.assetId, e1.coverSource, e1.cover.assetId], ["LOCATION", "5c000000-0000-4000-8000-0000000000b1", "MENU", cover.assetId]);
  assert.deepEqual([e2.profileSource, e2.profile.framing.zoom, e2.coverSource, e2.cover], ["MENU", 1.2, "HIDDEN", null]);
  assert.deepEqual([e3.profileSource, e3.coverSource], ["MENU", "MENU"]);
  // Edicao por parte, preservando a outra parte.
  const replaced = withLocationImage(locationDraft(identity, L3), "COVER", "5c000000-0000-4000-8000-0000000000c1");
  assert.deepEqual(replaced.cover, { mode: "REPLACE", image: { assetId: "5c000000-0000-4000-8000-0000000000c1", framing: defaultFraming } });
  assert.deepEqual(replaced.profile, { mode: "INHERIT" });
  assert.deepEqual(withLocationFraming(replaced, "COVER", { focusX: 0, focusY: 1, zoom: 2 }).cover.image.framing, { focusX: 0, focusY: 1, zoom: 2 });
  assert.equal(withLocationFraming(replaced, "PROFILE", defaultFraming), null, "parte herdada nao tem enquadramento proprio");
  assert.deepEqual(withLocationMode(replaced, "COVER", "HIDE").cover, { mode: "HIDE" });
  assert.deepEqual(withLocationMode(locationDraft(identity, L1), "PROFILE", "INHERIT").profile, { mode: "INHERIT" });
  assert.equal(withLocationMode(locationDraft(identity, L1), "PROFILE", "HIDE"), null, "foto nunca e ocultada");
  // Restaurar heranca: so no rascunho, mantendo a revisao-base para a gravacao.
  assert.deepEqual(restoreInheritance(locationDraft(identity, L2)), { locationId: L2, revision: 4, profile: { mode: "INHERIT" }, cover: { mode: "INHERIT" } });
  assert.equal(restoreInheritance(locationDraft(identity, L3)), null, "ja herda tudo");
  assert.deepEqual([hasEffectiveOverride(locationDraft(identity, L1)), hasEffectiveOverride(locationDraft(identity, L2)), hasEffectiveOverride(locationDraft(identity, L3))],
    [true, true, false]);
  // Mudanca no padrao: quais unidades herdam cada parte.
  assert.deepEqual(inheritingLocations(identity, "PROFILE", [L1, L2, L3]), [L2, L3]);
  assert.deepEqual(inheritingLocations(identity, "COVER", [L1, L2, L3]), [L1, L3]);
});
