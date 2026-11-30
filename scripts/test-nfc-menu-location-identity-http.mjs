// Somente fixtures do harness local (M2.2). Identidade POR UNIDADE pelo servidor real (next start): envio de imagem
// propria da unidade, ocultar capa, enquadramento, restaurar heranca, edicoes independentes e concorrentes, revisao e
// publicacao com snapshot por unidade (somente substituicoes efetivas), imutabilidade, isolamento e protecao de imagens.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { createMenu, newMenuIdempotencyKey, saveMenuDraft } from "../src/lib/nfc/menus.ts";

const origin = "http://127.0.0.1:3106";
const bucket = "nfc-identity-masters";
const decode = (value) => value.replaceAll("&quot;", '"').replaceAll("&#x27;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

// Campos de um formulario pelo data-testid, como um navegador: radio/checkbox so quando marcados.
function formByTestId(html, testId) {
  const match = [...html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/g)].find((m) => m[1].includes(`data-testid="${testId}"`));
  assert.ok(match, `Formulario nao encontrado: ${testId}`);
  const fields = new FormData();
  for (const input of match[2].matchAll(/<input\b[^>]*>/g)) {
    const tag = input[0];
    const name = tag.match(/\bname="([^"]*)"/)?.[1];
    if (!name) continue;
    const type = tag.match(/\btype="([^"]*)"/)?.[1] ?? "text";
    if ((type === "radio" || type === "checkbox") && !/\bchecked=""/.test(tag)) continue;
    if (type === "file") continue;
    fields.set(decode(name), decode(tag.match(/\bvalue="([^"]*)"/)?.[1] ?? ""));
  }
  return fields;
}

export async function testNfcMenuLocationIdentityUi({ users, orgA, orgB, sql, login, choose, writerClient, writerId }) {
  const menuIds = [];
  const locationIds = [];
  const jpeg = async (width, height, color) => new Blob([await sharp({ create: { width, height, channels: 3, background: color } })
    .jpeg({ quality: 85 }).toBuffer()], { type: "image/jpeg" });
  const location = (result) => result.response.headers.get("location") ?? "";
  const code = (result) => new URL(location(result), origin).searchParams.get("identidade");
  const unitRow = (menuId, loc) => sql(`select revision||'|'||profile_mode||'|'||coalesce(profile_asset_id::text,'-')||'|'||coalesce(profile_zoom::text,'-')
    ||'|'||cover_mode||'|'||coalesce(cover_asset_id::text,'-') from public.nfc_menu_location_identities where menu_id='${menuId}' and location_id='${loc}';`).trim();
  const aggregate = (menuId) => sql(`select location_identity_revision from public.nfc_menus where id='${menuId}';`).trim();
  const newLocation = (organizationId, name) => {
    const id = randomUUID();
    sql(`insert into public.locations(id, organization_id, name) values ('${id}','${organizationId}','${name}');`);
    locationIds.push(id);
    return id;
  };
  try {
    const a = await login(users.a);
    await choose(a, orgA);
    const multi = await login(users.multi);
    await choose(multi, orgA);
    const b = await login(users.b);
    await choose(b, orgB);
    const L1 = newLocation(orgA, "M22 Centro"), L2 = newLocation(orgA, "M22 Praia"), LB = newLocation(orgB, "M22 Outra Empresa");
    const menuId = (await createMenu(users.a.client, { organizationId: orgA, idempotencyKey: newMenuIdempotencyKey("create") })).menu.id;
    menuIds.push(menuId);
    assert.equal((await saveMenuDraft(users.a.client, { menuId, baseRevision: 1, content: { displayName: "Café Unidades", description: null, theme: "LIGHT",
      buttons: [{ position: 1, type: "WEBSITE", title: "Site", destinationUrl: "https://unidades.example.com/", visible: true }] } })).status, "CONFIRMED");
    const path = `/app/nfc/menus/${menuId}`;
    const uploadDefault = async (kind, blob) => {
      const fields = formByTestId((await a.request(path)).html, `upload-${kind.toLowerCase()}`);
      fields.set("file", blob, "padrao.jpg");
      return a.request(`${path}/identidade`, fields);
    };
    assert.equal(code(await uploadDefault("PROFILE", await jpeg(900, 900, "#1558c9"))), "foto-salva");
    assert.equal(code(await uploadDefault("COVER", await jpeg(1800, 600, "#030407"))), "capa-salva");

    // ===== Editor: unidades da empresa atual, heranca visivel =====
    let html = (await a.request(path)).html;
    assert.ok(html.includes(`data-testid="unit-${L1}"`) && html.includes(`data-testid="unit-${L2}"`) && !html.includes(`data-testid="unit-${LB}"`),
      "somente unidades da empresa atual");
    assert.ok(html.includes(`data-testid="unit-summary-${L1}">Usa a foto e a capa padrão<`), "unidade herda tudo");
    assert.ok(/data-testid="inheriting-profile"[^>]*>[^<]*M22 Centro, M22 Praia/.test(html), "padrao informa as unidades que herdam a foto");

    // ===== Foto propria (envio da unidade), capa oculta, enquadramento =====
    const unitUpload = async (browser, loc, kind, blob) => {
      const fields = formByTestId((await browser.request(path)).html, `unit-upload-${kind.toLowerCase()}-${loc}`);
      fields.set("file", blob, "unidade.jpg");
      return browser.request(`${path}/identidade`, fields);
    };
    assert.equal(code(await unitUpload(a, L1, "PROFILE", await jpeg(1200, 800, "#d4ff24"))), "unidade-foto-salva");
    const [rev1, pmode1, ownPhoto, , cmode1] = unitRow(menuId, L1).split("|");
    assert.deepEqual([rev1, pmode1, cmode1, aggregate(menuId)], ["1", "REPLACE", "INHERIT", "1"]);
    html = (await a.request(path)).html;
    assert.ok(html.includes(`data-testid="unit-summary-${L1}">Foto própria · Capa do padrão<`));
    assert.ok(/data-testid="inheriting-profile"[^>]*>[^<]*: M22 Praia\./.test(html), "L1 deixa de herdar a foto");
    const imageA = await fetch(`${origin}${path}/identidade/${ownPhoto}`, { headers: { Cookie: [...a.jar].map(([n, v]) => `${n}=${v}`).join("; ") } });
    assert.equal(imageA.status, 200, "imagem propria da unidade visivel no editor");
    assert.equal((await b.request(`${path}/identidade/${ownPhoto}`)).response.status, 404, "B nao ve a imagem da unidade de A");
    const hideL2 = formByTestId(html, `unit-form-${L2}`);
    hideL2.set("cover_mode", "HIDE");
    assert.equal(code(await a.request(path, hideL2)), "unidade-salva");
    assert.equal(unitRow(menuId, L2).split("|").slice(0, 2).concat(unitRow(menuId, L2).split("|")[4]).join("|"), "1|INHERIT|HIDE");
    const frameL1 = formByTestId((await a.request(path)).html, `unit-form-${L1}`);
    frameL1.set("profile_focus_x", "0.2"); frameL1.set("profile_zoom", "2.5");
    assert.equal(code(await a.request(path, frameL1)), "unidade-salva");
    assert.equal(unitRow(menuId, L1).split("|")[3], "2.5");
    assert.equal(aggregate(menuId), "3");
    console.log("PASS identidade M2.2: unidades da empresa atual; foto propria enviada, capa oculta e enquadramento salvos por unidade; heranca do padrao informada");

    // ===== Recusas: ocultar foto, revisao desatualizada, unidade/empresa alheia; nada gravado =====
    const before = aggregate(menuId);
    const hidePhoto = formByTestId((await a.request(path)).html, `unit-form-${L1}`);
    hidePhoto.set("profile_mode", "HIDE");
    assert.equal(code(await a.request(path, hidePhoto)), "invalido", "foto nunca e ocultada");
    const stale = formByTestId((await a.request(path)).html, `unit-form-${L2}`);
    stale.set("location_revision", "0"); stale.set("cover_mode", "INHERIT");
    assert.equal(code(await a.request(path, stale)), "conflito", "revisao da unidade desatualizada");
    const foreign = formByTestId((await a.request(path)).html, `unit-form-${L2}`);
    foreign.set("location_id", LB); foreign.set("location_revision", "0");
    assert.equal(new URL(location(await a.request(path, foreign)), origin).search, "?status=unavailable", "unidade de outra empresa");
    const foreignUpload = formByTestId((await a.request(path)).html, `unit-upload-cover-${L2}`);
    foreignUpload.set("location_id", LB); foreignUpload.set("location_revision", "0"); foreignUpload.set("file", await jpeg(50, 50, "#fff"), "x.jpg");
    assert.equal((await a.request(`${path}/identidade`, foreignUpload)).response.status, 404, "envio para unidade de outra empresa");
    const fromB = formByTestId((await a.request(path)).html, `unit-form-${L2}`);
    assert.equal(new URL(location(await b.request(path, fromB)), origin).search, "?status=unavailable", "B nao altera unidade de A");
    assert.equal(aggregate(menuId), before, "recusas nao gravam");
    console.log("PASS identidade M2.2: ocultar foto, revisao desatualizada, unidade de outra empresa (acao e envio) e outra empresa recusados sem gravar");

    // ===== Concorrencia: unidades diferentes prosseguem; mesma unidade => um conflito =====
    const pageA = (await a.request(path)).html, pageM = (await multi.request(path)).html;
    const indepA = formByTestId(pageA, `unit-form-${L1}`); indepA.set("profile_focus_y", "0.7");
    const indepM = formByTestId(pageM, `unit-form-${L2}`); indepM.set("cover_mode", "INHERIT");
    const independent = (await Promise.all([a.request(path, indepA), multi.request(path, indepM)])).map(code).sort();
    assert.deepEqual(independent, ["unidade-salva", "unidade-salva"], "unidades diferentes nao conflitam");
    const sameA = formByTestId((await a.request(path)).html, `unit-form-${L2}`); sameA.set("cover_mode", "HIDE");
    const sameM = formByTestId((await multi.request(path)).html, `unit-form-${L2}`); sameM.set("cover_mode", "HIDE");
    const same = (await Promise.all([a.request(path, sameA), multi.request(path, sameM)])).map(code).sort();
    assert.deepEqual(same, ["conflito", "unidade-salva"], "mesma unidade e mesma base: um salva, outro conflito");
    console.log(`PASS identidade M2.2: edicoes simultaneas em unidades diferentes ambas salvas; na mesma unidade, uma salva e outra recebe conflito`);

    // ===== Revisao e publicacao com snapshot por unidade =====
    const review = await a.request(`${path}/publicar`);
    assert.ok(review.html.includes('data-testid="review-units"') && (review.html.match(/data-testid="review-unit"/g) ?? []).length === 2,
      "revisao lista as 2 unidades com identidade propria");
    const confirm = formByTestId(review.html, "publish-form");
    assert.equal(confirm.get("base_location_identity_revision"), aggregate(menuId));
    confirm.set("confirmation", "confirm");
    // Unidade muda entre a revisao e a confirmacao: nada publicado.
    const changeL2 = formByTestId((await multi.request(path)).html, `unit-form-${L2}`); changeL2.set("cover_mode", "INHERIT");
    assert.equal(code(await multi.request(path, changeL2)), "unidade-salva");
    assert.ok(location(await a.request(`${path}/publicar`, confirm)).endsWith("/publicar?status=changed"), "unidade alterada desde a revisao");
    const hideAgain = formByTestId((await a.request(path)).html, `unit-form-${L2}`); hideAgain.set("cover_mode", "HIDE");
    assert.equal(code(await a.request(path, hideAgain)), "unidade-salva");
    const fresh = formByTestId((await a.request(`${path}/publicar`)).html, "publish-form");
    fresh.set("confirmation", "confirm");
    assert.ok(location(await a.request(`${path}/publicar`, fresh)).endsWith("?status=published"));
    const firstPub = sql(`select id from public.nfc_menu_publications where menu_id='${menuId}';`).trim();
    const snapshot = (pub) => sql(`select string_agg(location_id||':'||profile_mode||':'||profile_asset_id||':'||cover_mode||':'||coalesce(cover_asset_id::text,'-'), ' | ' order by location_id)
      from public.nfc_menu_publication_location_identities where publication_id='${pub}';`).trim();
    const defaultRow = sql(`select profile_asset_id||'|'||cover_asset_id from public.nfc_menus where id='${menuId}';`).trim().split("|");
    const expected = [[L1, `REPLACE:${ownPhoto}:INHERIT:${defaultRow[1]}`], [L2, `INHERIT:${defaultRow[0]}:HIDE:-`]].sort()
      .map(([loc, rest]) => `${loc}:${rest}`).join(" | ");
    assert.equal(snapshot(firstPub), expected, "snapshot efetivo: L1 foto propria + capa herdada; L2 foto herdada + capa oculta");
    console.log("PASS identidade M2.2: revisao lista as unidades; unidade alterada apos a revisao => changed; publicacao grava a identidade efetiva por unidade");

    // ===== Restaurar heranca: so no rascunho; publicacao anterior intacta; proxima publicacao sem L1 =====
    const restore = formByTestId((await a.request(path)).html, `unit-restore-${L1}`);
    assert.equal(code(await a.request(path, restore)), "unidade-heranca-restaurada");
    assert.equal(unitRow(menuId, L1).split("|").slice(1, 3).join("|"), "INHERIT|-");
    assert.equal(snapshot(firstPub), expected, "publicacao anterior intacta");
    assert.equal(sql(`select (unreferenced_since is null)::text from public.nfc_identity_assets where id='${ownPhoto}';`).trim(), "true",
      "foto usada so pelo snapshot da unidade continua protegida");
    assert.throws(() => sql(`delete from public.nfc_identity_assets where id='${ownPhoto}';`), "imagem de snapshot de unidade nao pode ser apagada");
    const again = formByTestId((await a.request(`${path}/publicar`)).html, "publish-form");
    again.set("confirmation", "confirm");
    assert.ok(location(await a.request(`${path}/publicar`, again)).endsWith("?status=published"));
    const secondPub = sql(`select id from public.nfc_menu_publications where menu_id='${menuId}' order by revision desc limit 1;`).trim();
    assert.equal(snapshot(secondPub), `${L2}:INHERIT:${defaultRow[0]}:HIDE:-`, "nova publicacao: L1 volta a herdar (sem linha)");
    console.log("PASS identidade M2.2: restaurar heranca vale so no rascunho; publicacao anterior intacta e imagem protegida; nova publicacao sem a unidade restaurada");
  } finally {
    if (menuIds.length) {
      const ids = menuIds.map((id) => `'${id}'`).join(",");
      sql(`begin; alter table public.nfc_menus disable trigger nfc_menus_guard;
        alter table public.nfc_menu_publications disable trigger nfc_menu_publications_immutable;
        alter table public.nfc_menu_publication_buttons disable trigger nfc_menu_publication_buttons_immutable;
        alter table public.nfc_menu_publication_location_identities disable trigger nfc_menu_publication_location_identities_immutable;
        alter table public.nfc_menu_location_identities disable trigger nfc_menu_location_identities_guard;
        update public.nfc_menus set current_publication_id=null, publication_revision=0, profile_asset_id=null, profile_focus_x=null,
          profile_focus_y=null, profile_zoom=null, cover_asset_id=null, cover_focus_x=null, cover_focus_y=null, cover_zoom=null where id in (${ids});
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
    if (locationIds.length) sql(`delete from public.locations where id in (${locationIds.map((id) => `'${id}'`).join(",")});`);
    sql(`delete from public.nfc_identity_assets where organization_id in ('${orgA}','${orgB}')
      and master_object in (select name from storage.objects where bucket_id='${bucket}' and owner_id='${writerId}');`);
    const leftovers = sql(`select name from storage.objects where bucket_id='${bucket}' and owner_id='${writerId}';`).trim().split("\n").filter(Boolean);
    if (leftovers.length) await writerClient.storage.from(bucket).remove(leftovers);
  }
}
