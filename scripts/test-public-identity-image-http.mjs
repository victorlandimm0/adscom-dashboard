// Somente fixtures do harness local (M3.1). Entrega PUBLICA da imagem de identidade pelo servidor real (next start):
// /p/{codigo}/imagem/{perfil|capa}-{versao}.webp com imagens reais, unidade com substituicao, autorizacao a cada pedido
// (inclusive 304), HEAD, revogacao por republicacao, bloqueio e desativacao, isolamento, falha do Storage, concorrencia
// e medicoes. M3.2: a pagina publica Variante B usa essas URLs (identidade efetiva da publicacao vigente).
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import http from "node:http";
import sharp from "sharp";
import { createUploadGate, uploadIdentityImage } from "../src/lib/nfc/identity-upload.ts";
import { createIdentityWriter, userUploadDeps } from "../src/lib/nfc/identity-upload-supabase.ts";
import { createMenu, newMenuIdempotencyKey, publishMenu, saveMenuDraft } from "../src/lib/nfc/menus.ts";
import { saveLocationIdentity, saveMenuIdentity } from "../src/lib/nfc/menu-identity-editor.ts";
import { configurePlateMenu, newPlateMenuIdempotencyKey } from "../src/lib/nfc/plate-menu-configuration.ts";
import { activatePlate, newActivationKey } from "../src/lib/nfc/plate-lifecycle.ts";
import { blockPlate, newBlockKey } from "../src/lib/nfc/plate-blocks.ts";

const bucket = "nfc-identity-masters";
const percentile = (values, p) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]; };

export async function testPublicIdentityImageHttp({ users, orgA, orgB, sql, origin, writerClient, writerId, readerId }) {
  const admin = users.admin.client;
  const menuIds = [];
  const plateIds = [];
  let unitId = null;
  const deps = { gate: createUploadGate({ maxGlobal: 2, maxPerUser: 1 }), writer: async () => createIdentityWriter(writerClient), ...userUploadDeps(admin) };
  const image = async (organizationId, color, kind = "PROFILE") => {
    const result = await uploadIdentityImage(deps, { userId: users.admin.id, organizationId, kind,
      file: new Uint8Array(await sharp({ create: { width: 640, height: 480, channels: 3, background: color } }).jpeg().toBuffer()) });
    assert.equal(result.status, "CONFIRMED", JSON.stringify(result));
    return result.asset.id;
  };
  const sha = (assetId) => sql(`select content_sha256 from public.nfc_identity_assets where id='${assetId}';`).trim();
  const version = (assetId) => sha(assetId).slice(0, 16);
  const framing = { focusX: 0.5, focusY: 0.5, zoom: 1 };
  const publishedMenu = async (organizationId, name, photo, cover) => {
    const menuId = (await createMenu(admin, { organizationId, idempotencyKey: newMenuIdempotencyKey("create") })).menu.id;
    menuIds.push(menuId);
    assert.equal((await saveMenuDraft(admin, { menuId, baseRevision: 1, content: { displayName: name, description: null, theme: "LIGHT",
      buttons: [{ position: 1, type: "WEBSITE", title: "Site", destinationUrl: "https://m31.example.com/", visible: true }] } })).status, "CONFIRMED");
    assert.equal((await saveMenuIdentity(admin, { menuId, baseRevision: 1, identity: { profile: { assetId: photo, framing },
      cover: cover ? { assetId: cover, framing } : null } })).status, "CONFIRMED");
    return menuId;
  };
  const publish = async (menuId) => {
    const row = sql(`select draft_revision||'|'||publication_revision||'|'||scope_revision||'|'||identity_revision||'|'||location_identity_revision
      from public.nfc_menus where id='${menuId}';`).trim().split("|").map(Number);
    const result = await publishMenu(admin, { menuId, baseDraftRevision: row[0], basePublicationRevision: row[1], baseScopeRevision: row[2],
      baseIdentityRevision: row[3], baseLocationIdentityRevision: row[4], idempotencyKey: newMenuIdempotencyKey("publish") });
    assert.equal(result.status, "CONFIRMED", JSON.stringify(result));
  };
  const plate = async (organizationId, menuId, locationId = null) => {
    const code = randomBytes(16).toString("base64url");
    const id = sql(`insert into public.nfc_plates(organization_id, public_code, status, created_by, location_id)
      values ('${organizationId}','${code}','PREPARED','${users.admin.id}',${locationId ? `'${locationId}'` : "null"}) returning id;`).trim().split("\n")[0];
    assert.equal((await configurePlateMenu(admin, { plateId: id, baseRevision: 0, menuId, idempotencyKey: newPlateMenuIdempotencyKey() })).status, "CONFIRMED");
    plateIds.push(id);
    assert.equal((await activatePlate(admin, { plateId: id, expectedStatus: "PREPARED", baseConfigurationRevision: 1, idempotencyKey: newActivationKey() })).status, "CONFIRMED");
    return { id, code };
  };
  const get = (code, file, headers = {}, method = "GET") => fetch(`${origin}/p/${code}/imagem/${file}`, { method, headers, redirect: "manual" });
  const timed = async (fn) => { const t = performance.now(); const response = await fn(); const body = await response.arrayBuffer(); return { response, body, ms: performance.now() - t }; };

  try {
    // ===== Fixtures: padrao (foto P + capa C), unidade L1 com foto U e capa oculta; empresa B com foto B =====
    const L1 = randomUUID();
    sql(`insert into public.locations(id, organization_id, name) values ('${L1}','${orgA}','M31 Unidade');`);
    unitId = L1;
    const P = await image(orgA, "#1558c9"), C = await image(orgA, "#030407", "COVER"), U = await image(orgA, "#d4ff24"), B = await image(orgB, "#ffffff");
    const menuA = await publishedMenu(orgA, "Café M31", P, C);
    assert.equal((await saveLocationIdentity(admin, { menuId: menuA, draft: { locationId: L1, revision: 0,
      profile: { mode: "REPLACE", image: { assetId: U, framing } }, cover: { mode: "HIDE" } } })).status, "CONFIRMED");
    await publish(menuA);
    const menuB = await publishedMenu(orgB, "Outra M31", B, null);
    await publish(menuB);
    const PU = await plate(orgA, menuA, L1), PD = await plate(orgA, menuA), PB = await plate(orgB, menuB), PX = await plate(orgA, menuA);
    // ===== M3.2: pagina Variante B com a identidade EFETIVA da publicacao vigente =====
    const styleHashes = (html) => [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => `'sha256-${createHash("sha256").update(m[1], "utf8").digest("base64")}'`).join(" ");
    const publicPage = async (code) => { const response = await fetch(`${origin}/p/${code}`); const html = await response.text();
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-security-policy"), `default-src 'none'; style-src ${styleHashes(html)}; img-src 'self'; font-src 'self'; script-src 'nonce-${html.match(/nonce="([^"]+)"/)[1]}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
      assert.ok(!/<script|\sstyle=|unsafe-inline/i.test(html.replace(/<script src="\/menu\/extras\.[0-9a-f]{12}\.js" integrity="sha384-[A-Za-z0-9+\/=]+" nonce="[A-Za-z0-9+\/=]+" defer><\/script>/g, "")) && !html.includes(orgA) && !html.includes("master.webp") && !html.includes(bucket), "sem JS, estilo inline, IDs ou caminhos");
      for (const src of html.matchAll(/<img[^>]*\ssrc="([^"]*)"/g)) assert.match(src[1], new RegExp(`^/p/${code}/imagem/(perfil|capa)-[0-9a-f]{16}\.webp$`), "imagens somente da rota publica da propria placa");
      return html; };
    const unitHtml = await publicPage(PU.code);
    assert.ok(unitHtml.includes(`<div class="palco vazio"></div><div class="folha"><header><div class="face foto" aria-hidden="true"><img class="ip" src="/p/${PU.code}/imagem/perfil-${version(U)}.webp"`),
      "unidade: foto PROPRIA e capa oculta (faixa tonal)");
    assert.ok(!unitHtml.includes(version(P)) && !unitHtml.includes(version(C)), "unidade: nada do padrao substituido");
    const PD0 = await plate(orgA, menuA);
    const defaultHtml = await publicPage(PD0.code);
    assert.ok(defaultHtml.includes(`<img class="ic" src="/p/${PD0.code}/imagem/capa-${version(C)}.webp"`) && defaultHtml.includes(`<img class="ip" src="/p/${PD0.code}/imagem/perfil-${version(P)}.webp"`),
      "sem unidade: foto e capa do padrao");
    for (const src of defaultHtml.matchAll(/<img[^>]*\ssrc="([^"]*)"/g)) assert.equal((await fetch(`${origin}${src[1]}`)).status, 200, "toda imagem da pagina e entregue");
    // Rascunho alterado (nova foto ainda nao publicada) nunca aparece na pagina publica.
    const draftOnly = await image(orgA, "#ff0000");
    assert.equal((await saveMenuIdentity(admin, { menuId: menuA, baseRevision: Number(sql(`select identity_revision from public.nfc_menus where id='${menuA}';`)),
      identity: { profile: { assetId: draftOnly, framing }, cover: { assetId: C, framing } } })).status, "CONFIRMED");
    assert.ok(!(await publicPage(PD0.code)).includes(version(draftOnly)), "rascunho nao chega a pagina publica");
    // Restaura o rascunho (os cenarios seguintes republicam o menu esperando a foto P).
    assert.equal((await saveMenuIdentity(admin, { menuId: menuA, baseRevision: Number(sql(`select identity_revision from public.nfc_menus where id='${menuA}';`)),
      identity: { profile: { assetId: P, framing }, cover: { assetId: C, framing } } })).status, "CONFIRMED");
    // Publicacao ANTIGA (sem identidade, anterior a foto obrigatoria): simulada na fixture anulando o snapshot.
    const menuOld = await publishedMenu(orgA, "Antigo M32", P, null);
    await publish(menuOld);
    sql(`begin; alter table public.nfc_menu_publications disable trigger nfc_menu_publications_immutable;
      update public.nfc_menu_publications set identity_revision=null, location_identity_revision=null, location_override_count=null, profile_asset_id=null,
        profile_focus_x=null, profile_focus_y=null, profile_zoom=null where menu_id='${menuOld}';
      alter table public.nfc_menu_publications enable trigger nfc_menu_publications_immutable; commit;`);
    const PO = await plate(orgA, menuOld);
    const oldHtml = await publicPage(PO.code);
    assert.ok(oldHtml.includes('<div class="palco vazio"></div><div class="folha"><header><div class="face" aria-hidden="true">A</div><h1>Antigo M32</h1>') && !oldHtml.includes("<img"),
      "publicacao antiga: inicial do estabelecimento e faixa tonal, sem imagens");
    // M3.3: fontes versionadas com cache imutavel; pagina e imagens continuam sem cache compartilhado (revogacao imediata).
    const fontUrls = [...new Set([...oldHtml.matchAll(/url\((\/fonts\/menu\/[a-z0-9.-]+\.woff2)\)/g)].map((m) => m[1]))];
    assert.equal(fontUrls.length, 4);
    for (const font of fontUrls) {
      const response = await fetch(`${origin}${font}`);
      assert.deepEqual([response.status, response.headers.get("cache-control"), response.headers.get("content-type")],
        [200, "public, max-age=31536000, immutable", "font/woff2"], font);
      await response.arrayBuffer();
    }
    assert.equal((await fetch(`${origin}/fonts/menu/OFL.txt`)).headers.get("cache-control"), "public, max-age=0", "so as fontes versionadas sao imutaveis");
    assert.equal((await fetch(`${origin}/p/${PO.code}`)).headers.get("cache-control"), "no-store");
    console.log("PASS pagina M3.2: CSP por hash da resposta (img/font 'self'); unidade com foto propria e capa oculta; padrao com foto e capa; rascunho fora; publicacao antiga com inicial; fontes versionadas imutaveis");

    // ===== 200, HEAD, 304 =====
    const ok = await timed(() => get(PU.code, `perfil-${version(U)}.webp`));
    assert.equal(ok.response.status, 200);
    assert.equal(createHash("sha256").update(Buffer.from(ok.body)).digest("hex"), sha(U), "bytes exatamente os registrados");
    const meta = await sharp(Buffer.from(ok.body)).metadata();
    assert.equal(meta.format, "webp");
    const h = ok.response.headers;
    assert.deepEqual([h.get("content-type"), h.get("cache-control"), h.get("etag"), h.get("x-content-type-options"), h.get("cross-origin-resource-policy"),
      h.get("x-robots-tag"), h.get("referrer-policy"), h.get("set-cookie")],
      ["image/webp", "private, no-cache, must-revalidate", `"${version(U)}"`, "nosniff", "same-origin", "noindex, nofollow", "no-referrer", null]);
    assert.match(h.get("content-security-policy"), /default-src 'none'.*sandbox/);
    const text = JSON.stringify([...h]);
    for (const secret of [orgA, U, "master.webp", bucket]) assert.ok(!text.includes(secret), `cabecalhos sem ${secret}`);
    const head = await timed(() => get(PU.code, `perfil-${version(U)}.webp`, {}, "HEAD"));
    // O Next.js remove o Content-Length de HEAD sem corpo; status, ETag, cache e cabecalhos de seguranca sao os do GET.
    assert.deepEqual([head.response.status, head.body.byteLength, head.response.headers.get("etag"), head.response.headers.get("cache-control"),
      head.response.headers.get("content-type"), head.response.headers.get("x-content-type-options")],
      [200, 0, `"${version(U)}"`, "private, no-cache, must-revalidate", "image/webp", "nosniff"]);
    assert.ok([null, String(ok.body.byteLength)].includes(head.response.headers.get("content-length")), "Content-Length, se presente, igual ao do GET");
    for (const method of ["GET", "HEAD"]) {
      const conditional = await timed(() => get(PU.code, `perfil-${version(U)}.webp`, { "If-None-Match": `"${version(U)}"` }, method));
      assert.deepEqual([conditional.response.status, conditional.body.byteLength], [304, 0], method);
    }
    assert.equal((await get(PU.code, `perfil-${version(U)}.webp?x=1`)).status, 200, "query string ignorada");
    console.log("PASS identidade M3.1: GET 200 com bytes conferidos e cabecalhos restritivos; HEAD igual sem corpo; 304 por ETag (GET e HEAD); sem IDs ou caminhos");

    // ===== Identidade efetiva e isolamento: so a imagem efetiva da publicacao vigente da placa =====
    const statusOf = async (code, file, headers) => (await get(code, file, headers)).status;
    const cases = [
      [PU.code, `capa-${version(C)}.webp`, 404, "unidade: capa oculta"],
      [PU.code, `perfil-${version(P)}.webp`, 404, "unidade: foto do padrao nao e a efetiva"],
      [PD.code, `perfil-${version(P)}.webp`, 200, "sem unidade: foto do padrao"],
      [PD.code, `capa-${version(C)}.webp`, 200, "sem unidade: capa do padrao"],
      [PD.code, `perfil-${version(U)}.webp`, 404, "sem unidade: foto da unidade nao"],
      [PB.code, `perfil-${version(P)}.webp`, 404, "empresa B: imagem de A"],
      [PU.code, `perfil-${version(B)}.webp`, 404, "empresa A: imagem de B"],
      [PB.code, `perfil-${version(B)}.webp`, 200, "empresa B: a propria"],
      [PU.code, "perfil-xyz.webp", 404, "versao malformada"],
      [PU.code, `perfil-${version(U).toUpperCase()}.webp`, 404, "maiusculas"],
      [PU.code, `perfil-${version(U)}.png`, 404, "extensao"],
      [PU.code, `logo-${version(U)}.webp`, 404, "parte desconhecida"],
      ["curto", `perfil-${version(U)}.webp`, 404, "codigo malformado"],
      [randomBytes(16).toString("base64url"), `perfil-${version(U)}.webp`, 404, "codigo inexistente"],
    ];
    for (const [code, file, expected, label] of cases) assert.equal(await statusOf(code, file), expected, label);
    console.log("PASS identidade M3.1: so a imagem efetiva da publicacao vigente (unidade com substituicao, capa oculta, padrao); isolamento entre empresas; formatos invalidos 404");

    // ===== Revogacao: republicacao, bloqueio, desativacao — inclusive com ETag (nunca 304) =====
    assert.equal((await saveLocationIdentity(admin, { menuId: menuA, draft: { locationId: L1, revision: 1, profile: { mode: "INHERIT" }, cover: { mode: "INHERIT" } } })).status, "CONFIRMED");
    assert.equal(await statusOf(PU.code, `perfil-${version(U)}.webp`), 200, "rascunho alterado nao muda o publico");
    await publish(menuA);
    assert.equal(await statusOf(PU.code, `perfil-${version(U)}.webp`), 404, "republicacao revoga a versao anterior");
    assert.equal(await statusOf(PU.code, `perfil-${version(U)}.webp`, { "If-None-Match": `"${version(U)}"` }), 404, "ETag antigo nao vira 304");
    assert.equal(await statusOf(PU.code, `perfil-${version(P)}.webp`), 200, "unidade volta a herdar o padrao");
    assert.equal((await blockPlate(admin, { plateId: PD.id, idempotencyKey: newBlockKey(), reason: "Placa furtada no balcao" })).status, "CONFIRMED");
    assert.equal(await statusOf(PD.code, `perfil-${version(P)}.webp`), 404, "placa bloqueada");
    assert.equal(await statusOf(PD.code, `perfil-${version(P)}.webp`, { "If-None-Match": `"${version(P)}"` }), 404, "bloqueada: sem 304");
    sql(`update public.nfc_plates set status='INACTIVE' where id='${PX.id}';`);
    assert.equal(await statusOf(PX.code, `perfil-${version(P)}.webp`), 404, "placa inativa");
    assert.equal(await statusOf(PX.code, `perfil-${version(P)}.webp`, { "If-None-Match": "*" }), 404, "inativa: sem 304");
    console.log("PASS identidade M3.1: republicacao, bloqueio e desativacao revogam na hora (GET, HEAD e condicional nunca devolvem 304 sem autorizacao)");

    // ===== Falha do Storage: leitora sem acesso => 503 neutro; restaurada => 200 =====
    sql(`delete from nfc_private.identity_storage_readers where user_id='${readerId}';`);
    const failed = await get(PU.code, `perfil-${version(P)}.webp`);
    assert.deepEqual([failed.status, failed.headers.get("cache-control"), (await failed.arrayBuffer()).byteLength], [503, "no-store", 0]);
    assert.equal(await statusOf(PU.code, `perfil-${version(P)}.webp`, { "If-None-Match": `"${version(P)}"` }), 304, "304 nao depende do Storage");
    sql(`insert into nfc_private.identity_storage_readers(user_id) values ('${readerId}');`);
    assert.equal(await statusOf(PU.code, `perfil-${version(P)}.webp`), 200, "Storage de volta: entrega normal");
    console.log("PASS identidade M3.1: falha do Storage => 503 neutro sem corpo; 304 continua apos autorizacao; recuperacao automatica");

    // ===== Concorrencia e medicoes =====
    const file = `perfil-${version(P)}.webp`;
    const sequential = [], conditional = [], conditionalRaw = [], pageTimes = [];
    // 304 medido tambem com node:http (sem o cliente fetch), para separar o tempo do servidor de artefatos do cliente.
    const raw304 = () => new Promise((resolve, reject) => {
      const t = performance.now();
      const req = http.request(`${origin}/p/${PU.code}/imagem/${file}`, { headers: { "If-None-Match": `"${version(P)}"` }, agent: false }, (res) => {
        res.resume();
        res.on("end", () => resolve({ status: res.statusCode, ms: performance.now() - t }));
      });
      req.on("error", reject);
      req.end();
    });
    for (let i = 0; i < 30; i++) {
      sequential.push((await timed(() => get(PU.code, file))).ms);
      conditional.push((await timed(() => get(PU.code, file, { "If-None-Match": `"${version(P)}"` }))).ms);
      const rawResult = await raw304();
      assert.equal(rawResult.status, 304);
      conditionalRaw.push(rawResult.ms);
      pageTimes.push((await timed(() => fetch(`${origin}/p/${PU.code}`))).ms);
    }
    const started = performance.now();
    const burst = await Promise.all(Array.from({ length: 30 }, () => timed(() => get(PU.code, file))));
    const wall = performance.now() - started;
    assert.ok(burst.every((r) => r.response.status === 200 && createHash("sha256").update(Buffer.from(r.body)).digest("hex") === sha(P)),
      `30 simultaneas: ${JSON.stringify(burst.map((r) => r.response.status))}`);
    // Republicacao durante leituras simultaneas: cada resposta e a imagem pedida (200) ou 404; nunca bytes de outra versao.
    const newPhoto = await image(orgA, "#ff00aa");
    const draft = Number(sql(`select identity_revision from public.nfc_menus where id='${menuA}';`).trim());
    assert.equal((await saveMenuIdentity(admin, { menuId: menuA, baseRevision: draft, identity: { profile: { assetId: newPhoto, framing }, cover: { assetId: C, framing } } })).status, "CONFIRMED");
    const racing = Promise.all(Array.from({ length: 20 }, () => timed(() => get(PU.code, file))));
    await publish(menuA);
    const raced = await racing;
    assert.ok(raced.every((r) => (r.response.status === 200 && createHash("sha256").update(Buffer.from(r.body)).digest("hex") === sha(P)) || r.response.status === 404),
      JSON.stringify(raced.map((r) => r.response.status)));
    assert.equal(await statusOf(PU.code, `perfil-${version(newPhoto)}.webp`), 200);
    const f = (values) => `p50 ${percentile(values, 0.5).toFixed(1)} ms, p95 ${percentile(values, 0.95).toFixed(1)} ms`;
    console.log(`PASS identidade M3.1: medicoes (next start local) — imagem 200: ${f(sequential)}; 304: ${f(conditional)}; pagina /p: ${f(pageTimes)};`
      + ` 304 via node:http: ${f(conditionalRaw)};`
      + ` 30 simultaneas: ${wall.toFixed(0)} ms no total, ${f(burst.map((r) => r.ms))}; republicacao concorrente: ${raced.filter((r) => r.response.status === 200).length} x 200 e`
      + ` ${raced.filter((r) => r.response.status === 404).length} x 404, nenhuma imagem trocada`);
  } finally {
    // Placas deste modulo (e o que as referencia) antes da unidade: os modulos seguintes esperam as empresas sem unidades.
    if (plateIds.length) {
      const plates = plateIds.map((id) => `'${id}'`).join(",");
      sql(`begin; alter table public.nfc_security_blocks disable trigger nfc_security_blocks_guard;
        delete from public.nfc_security_blocks where plate_id in (${plates});
        alter table public.nfc_security_blocks enable trigger nfc_security_blocks_guard;
        alter table public.nfc_plate_status_transitions disable trigger nfc_plate_status_transitions_immutable;
        delete from public.nfc_plate_status_transitions where plate_id in (${plates});
        alter table public.nfc_plate_status_transitions enable trigger nfc_plate_status_transitions_immutable;
        alter table public.nfc_plate_configurations disable trigger nfc_plate_configurations_immutable;
        update public.nfc_plates set current_configuration_id = null, configuration_revision = 0 where id in (${plates});
        delete from public.nfc_plate_configurations where plate_id in (${plates});
        alter table public.nfc_plate_configurations enable trigger nfc_plate_configurations_immutable;
        delete from public.nfc_plates where id in (${plates}); commit;`);
    }
    if (menuIds.length) {
      const ids = menuIds.map((id) => `'${id}'`).join(",");
      sql(`begin; alter table public.nfc_menus disable trigger nfc_menus_guard;
        alter table public.nfc_menu_publications disable trigger nfc_menu_publications_immutable;
        alter table public.nfc_menu_publication_buttons disable trigger nfc_menu_publication_buttons_immutable;
        alter table public.nfc_menu_publication_location_identities disable trigger nfc_menu_publication_location_identities_immutable;
        alter table public.nfc_menu_location_identities disable trigger nfc_menu_location_identities_guard;
        update public.nfc_menus set current_publication_id=null, publication_revision=0, profile_asset_id=null, profile_focus_x=null, profile_focus_y=null, profile_zoom=null,
          cover_asset_id=null, cover_focus_x=null, cover_focus_y=null, cover_zoom=null where id in (${ids});
        delete from public.nfc_menu_publication_location_identities where publication_id in (select id from public.nfc_menu_publications where menu_id in (${ids}));
        delete from public.nfc_menu_location_identities where menu_id in (${ids});
        delete from public.nfc_menu_publication_buttons where publication_id in (select id from public.nfc_menu_publications where menu_id in (${ids}));
        delete from public.nfc_menu_publications where menu_id in (${ids});
        alter table public.nfc_menu_location_identities enable trigger nfc_menu_location_identities_guard;
        alter table public.nfc_menu_publication_location_identities enable trigger nfc_menu_publication_location_identities_immutable;
        alter table public.nfc_menu_publication_buttons enable trigger nfc_menu_publication_buttons_immutable;
        alter table public.nfc_menu_publications enable trigger nfc_menu_publications_immutable;
        alter table public.nfc_menus enable trigger nfc_menus_guard; commit;`);
    }
    if (unitId) sql(`delete from public.locations where id='${unitId}';`);
    sql(`insert into nfc_private.identity_storage_readers(user_id) values ('${readerId}') on conflict do nothing;`);
    sql(`delete from public.nfc_identity_assets where organization_id in ('${orgA}','${orgB}')
      and master_object in (select name from storage.objects where bucket_id='${bucket}' and owner_id='${writerId}');`);
    const leftovers = sql(`select name from storage.objects where bucket_id='${bucket}' and owner_id='${writerId}';`).trim().split("\n").filter(Boolean);
    if (leftovers.length) await writerClient.storage.from(bucket).remove(leftovers);
  }
}
