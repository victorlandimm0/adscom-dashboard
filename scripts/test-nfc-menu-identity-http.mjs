// Somente fixtures do harness local (M2.0). Foto de perfil e capa no RASCUNHO pelo servidor real (next start):
// upload por rota propria com teto proprio e mesma origem, imagem autenticada sem cache, enquadramento e remocao da
// capa por Server Actions pequenas (limite global de 1 MB), isolamento, concorrencia e publicacao INALTERADA.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { createMenu, newMenuIdempotencyKey, publishMenu, saveMenuDraft } from "../src/lib/nfc/menus.ts";

const origin = "http://127.0.0.1:3106";
const bucket = "nfc-identity-masters";

export async function testNfcMenuIdentityUi({ users, orgA, orgB, sql, login, formFields, choose, writerClient, writerId }) {
  const menuIds = [];
  const jpeg = async (width, height, color = "#1558c9") => new Blob([await sharp({ create: { width, height, channels: 3, background: color } })
    .jpeg({ quality: 85 }).toBuffer()], { type: "image/jpeg" });
  const menuRow = (menuId) => sql(`select identity_revision||'|'||coalesce(profile_asset_id::text,'-')||'|'||coalesce(profile_focus_x::text,'-')||','
    ||coalesce(profile_focus_y::text,'-')||','||coalesce(profile_zoom::text,'-')||'|'||coalesce(cover_asset_id::text,'-')||'|'||coalesce(cover_focus_x::text,'-')||','
    ||coalesce(cover_focus_y::text,'-')||','||coalesce(cover_zoom::text,'-')||'|'||draft_revision||'|'||publication_revision
    from public.nfc_menus where id='${menuId}';`).trim().split("|");
  const objects = () => Number(sql(`select count(*) from storage.objects where bucket_id='${bucket}' and owner_id='${writerId}';`).trim());
  const publications = (menuId) => Number(sql(`select count(*) from public.nfc_menu_publications where menu_id='${menuId}';`).trim());
  const location = (result) => result.response.headers.get("location") ?? "";
  const upload = async (browser, menuId, kind, file, base) => {
    const page = await browser.request(`/app/nfc/menus/${menuId}`);
    const fields = formFields(page.html, `name="kind" value="${kind}"`);
    if (base !== undefined) fields.set("base_revision", String(base));
    fields.set("file", file, "imagem.jpg");
    return browser.request(`/app/nfc/menus/${menuId}/identidade`, fields);
  };
  const framing = async (browser, menuId, part, values) => {
    const page = await browser.request(`/app/nfc/menus/${menuId}`);
    const fields = formFields(page.html, `name="part" value="${part}"`);
    for (const [key, value] of Object.entries(values)) fields.set(key, value);
    return { fields, result: await browser.request(`/app/nfc/menus/${menuId}`, fields) };
  };
  try {
    const a = await login(users.a);
    await choose(a, orgA);
    const created = await createMenu(users.a.client, { organizationId: orgA, idempotencyKey: newMenuIdempotencyKey("create") });
    const menuId = created.menu.id;
    menuIds.push(menuId);
    const path = `/app/nfc/menus/${menuId}`;
    const editor = await a.request(path);
    assert.equal(editor.response.status, 200);
    assert.ok(editor.html.includes('data-testid="identity-images"') && editor.html.includes('data-testid="profile-required"'), "area de identidade e aviso da foto");
    assert.ok(!editor.html.includes('name="focus_x"'), "sem imagem, sem enquadramento");

    // ===== Upload da foto: rota propria -> processamento -> gravador -> registro -> rascunho =====
    const before = objects();
    const sent = await upload(a, menuId, "PROFILE", await jpeg(3000, 2000));
    assert.equal(sent.response.status, 303);
    assert.equal(location(sent), `${path}?identidade=foto-salva#identidade`);
    const [revision, profileAsset, profileFraming, coverAsset, , draftRevision, publicationRevision] = menuRow(menuId);
    assert.deepEqual([revision, profileFraming, coverAsset, draftRevision, publicationRevision], ["2", "0.5,0.5,1", "-", "1", "0"]);
    assert.equal(objects(), before + 1);
    assert.equal(sql(`select format||'|'||width||'|'||height||'|'||created_by from public.nfc_identity_assets where id='${profileAsset}';`).trim(),
      `webp|1024|683|${users.a.id}`);
    const withPhoto = await a.request(`${path}?identidade=foto-salva`);
    assert.ok(withPhoto.html.includes("Foto de perfil salva no rascunho") && !withPhoto.html.includes('data-testid="profile-required"'));
    assert.ok(withPhoto.html.includes(`src="${path}/identidade/${profileAsset}"`), "previa pela rota autenticada");
    assert.ok(!withPhoto.html.includes("remove-profile") && !/Remover foto/i.test(withPhoto.html), "foto de perfil nao tem remocao nem ocultacao");
    console.log("PASS identidade M2.0: foto enviada pela rota propria, processada (1024 px WebP), salva no rascunho com enquadramento inicial; publicacao intocada");

    // ===== Imagem autenticada: privada, sem cache; isolamento =====
    const image = await fetch(`${origin}${path}/identidade/${profileAsset}`, { headers: { Cookie: [...a.jar].map(([n, v]) => `${n}=${v}`).join("; ") } });
    assert.equal(image.status, 200);
    assert.equal(image.headers.get("content-type"), "image/webp");
    assert.equal(image.headers.get("cache-control"), "private, no-store, max-age=0");
    assert.equal(image.headers.get("x-content-type-options"), "nosniff");
    const meta = await sharp(Buffer.from(await image.arrayBuffer())).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height], ["webp", 1024, 683]);
    const b = await login(users.b);
    await choose(b, orgB);
    const multi = await login(users.multi);
    await choose(multi, orgB);
    for (const [label, browser] of [["B", b], ["multi em B", multi]]) {
      const denied = await browser.request(`${path}/identidade/${profileAsset}`);
      assert.equal(denied.response.status, 404, label);
      assert.notEqual(denied.response.headers.get("content-type"), "image/webp", label);
    }
    const anonymous = await fetch(`${origin}${path}/identidade/${profileAsset}`, { redirect: "manual" });
    assert.ok([307, 404].includes(anonymous.status) && anonymous.headers.get("content-type") !== "image/webp", "anonimo sem imagem");
    const foreign = await a.request(`${path}/identidade/${menuId}`);
    assert.equal(foreign.response.status, 404, "ativo fora da identidade do rascunho");
    console.log("PASS identidade M2.0: imagem so para a empresa atual do menu, privada e sem cache; B, multi em B, anonimo e ativo alheio recebem 404");

    // ===== Capa, enquadramento ajustavel e remocao (Server Actions pequenas) =====
    assert.equal(location(await upload(a, menuId, "COVER", await jpeg(4000, 1500, "#030407"))), `${path}?identidade=capa-salva#identidade`);
    let row = menuRow(menuId);
    const coverId = row[3];
    assert.deepEqual([row[0], row[2], row[4]], ["3", "0.5,0.5,1", "0.5,0.5,1"]);
    assert.equal(sql(`select width||'x'||height from public.nfc_identity_assets where id='${coverId}';`).trim(), "2560x960");
    const saved = await framing(a, menuId, "COVER", { focus_x: "0.25", focus_y: "0.75", zoom: "2.5" });
    assert.equal(saved.result.response.status, 303);
    assert.ok(location(saved.result).endsWith(`${path}?identidade=enquadramento-salvo#identidade`));
    row = menuRow(menuId);
    assert.deepEqual([row[0], row[2], row[4]], ["4", "0.5,0.5,1", "0.25,0.75,2.5"], "so a capa mudou; foto preservada");
    // ===== M3.2: previa autenticada com a identidade do RASCUNHO (Variante B) =====
    assert.equal((await saveMenuDraft(users.a.client, { menuId, baseRevision: 1, content: { displayName: "Prévia M32", description: null, theme: "DARK",
      buttons: [{ position: 1, type: "WEBSITE", title: "Site", destinationUrl: "https://previa-m32.example.com/", visible: true }] } })).status, "CONFIRMED");
    const cookieOf = (browser) => [...browser.jar].map(([n, v]) => `${n}=${v}`).join("; ");
    const preview = await fetch(`${origin}${path}/previa`, { headers: { Cookie: cookieOf(a) } });
    const previewHtml = await preview.text();
    assert.equal(preview.status, 200);
    assert.ok(previewHtml.includes(`<img class="ic" src="${path}/identidade/${coverId}"`) && previewHtml.includes(`<img class="ip" src="${path}/identidade/${profileAsset}"`),
      "foto e capa do rascunho pela rota autenticada");
    assert.ok(previewHtml.includes("<style>.ic{object-position:25% 75%;transform:scale(2.5);transform-origin:25% 75%}.ip{object-position:50% 50%;transform:scale(1);transform-origin:50% 50%}</style>"),
      "enquadramento do rascunho");
    assert.ok(!previewHtml.includes("/p/") && !/<script|\sstyle=/i.test(previewHtml.replace(/<script src="\/menu\/extras\.[0-9a-f]{12}\.js" integrity="sha384-[A-Za-z0-9+\/=]+" nonce="[A-Za-z0-9+\/=]+" defer><\/script>/g, "")) && previewHtml.includes('<body class="dark">'));
    const hashes = [...previewHtml.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => `'sha256-${createHash("sha256").update(m[1], "utf8").digest("base64")}'`).join(" ");
    assert.equal(preview.headers.get("content-security-policy"), `default-src 'none'; style-src ${hashes}; img-src 'self'; font-src 'self'; script-src 'nonce-${previewHtml.match(/nonce="([^"]+)"/)[1]}'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`);
    for (const asset of [profileAsset, coverId]) {
      assert.equal((await fetch(`${origin}${path}/identidade/${asset}`, { headers: { Cookie: cookieOf(a) } })).status, 200, "imagem da previa entregue ao usuario autorizado");
      assert.notEqual((await fetch(`${origin}${path}/identidade/${asset}`, { redirect: "manual" })).status, 200, "imagem da previa nunca anonima");
    }
    console.log("PASS previa M3.2: identidade do rascunho (foto, capa, enquadramento) pela rota autenticada, sem URL publica, CSP por hash com frame-ancestors self");
    const page = await a.request(path);
    assert.ok(page.html.includes('name="focus_x"') && page.html.includes('value="0.25"') && page.html.includes('value="2.5"'), "controles partem do valor salvo");
    const invalid = await framing(a, menuId, "COVER", { zoom: "0.5" });
    assert.ok(location(invalid.result).includes("identidade=enquadramento-invalido"));
    const stale = await framing(a, menuId, "PROFILE", { asset_id: coverId, focus_x: "0.1" });
    assert.ok(location(stale.result).includes("identidade=conflito"), "imagem diferente da exibida");
    assert.equal(menuRow(menuId)[0], "4", "recusas nao gravam");
    const noConfirm = formFields(page.html, ">Remover capa</button>");
    noConfirm.delete("confirmation");
    assert.ok(location(await a.request(path, noConfirm)).includes("identidade=confirmar-remocao"));
    assert.equal(menuRow(menuId)[3], coverId);
    const removal = formFields(page.html, ">Remover capa</button>");
    removal.set("confirmation", "confirm");
    assert.ok(location(await a.request(path, removal)).includes("identidade=capa-removida"));
    row = menuRow(menuId);
    assert.deepEqual([row[0], row[1], row[3]], ["5", profileAsset, "-"], "capa removida; foto intacta");
    console.log("PASS identidade M2.0: capa enviada (2560 px), enquadramento salvo so na parte e preservado na tela, zoom < 1 e imagem divergente recusados, capa removida com confirmacao");

    // ===== Autorizacao, origem, limites e arquivos invalidos: nada gravado =====
    const count = objects();
    const crossFields = new FormData();
    crossFields.set("kind", "PROFILE"); crossFields.set("base_revision", menuRow(menuId)[0]); crossFields.set("file", await jpeg(40, 40), "x.jpg");
    const cookie = (browser) => [...browser.jar].map(([n, v]) => `${n}=${v}`).join("; ");
    const asB = await fetch(`${origin}${path}/identidade`, { method: "POST", body: crossFields, redirect: "manual", headers: { Origin: origin, Cookie: cookie(b) } });
    assert.equal(asB.status, 404, "B nao envia para menu de A");
    const evil = await fetch(`${origin}${path}/identidade`, { method: "POST", body: crossFields, redirect: "manual", headers: { Origin: "http://evil.example", Cookie: cookie(a) } });
    assert.equal(evil.status, 403, "origem cruzada recusada");
    const noOrigin = await fetch(`${origin}${path}/identidade`, { method: "POST", body: crossFields, redirect: "manual", headers: { Cookie: cookie(a) } });
    assert.equal(noOrigin.status, 403, "sem Origin recusado");
    const anon = await fetch(`${origin}${path}/identidade`, { method: "POST", body: crossFields, redirect: "manual", headers: { Origin: origin } });
    assert.ok([303, 307].includes(anon.status) && (anon.headers.get("location") ?? "").includes("/login"), "anonimo vai ao login");
    const huge = await upload(a, menuId, "PROFILE", new Blob([new Uint8Array(6 * 1024 * 1024)], { type: "image/jpeg" }));
    assert.ok(location(huge).includes("identidade=arquivo-grande"), "acima de 5 MB");
    const broken = await upload(a, menuId, "PROFILE", new Blob([Buffer.from((await (await jpeg(500, 500)).arrayBuffer())).subarray(0, 300)], { type: "image/jpeg" }));
    assert.ok(location(broken).includes("identidade=corrompida") || location(broken).includes("identidade=formato"), location(broken));
    const svg = await upload(a, menuId, "COVER", new Blob(["<svg xmlns='http://www.w3.org/2000/svg'/>"], { type: "image/svg+xml" }));
    assert.ok(location(svg).includes("identidade=formato"));
    const tooWide = await upload(a, menuId, "COVER", new Blob([await sharp({ create: { width: 4097, height: 10, channels: 3, background: "#fff" } }).png().toBuffer()], { type: "image/png" }));
    assert.ok(location(tooWide).includes("identidade=dimensoes"));
    const outdated = await upload(a, menuId, "COVER", await jpeg(60, 60), 1);
    assert.ok(location(outdated).includes("identidade=conflito"), "revisao desatualizada antes de processar");
    assert.equal(objects(), count, "nenhuma recusa gravou objeto");
    console.log("PASS identidade M2.0: B (404), origem cruzada/ausente (403) e anonimo (login) recusados; 6 MB, truncado, SVG, 4097 px e revisao desatualizada recusados sem objeto");

    // ===== Concorrencia: dois envios simultaneos e dois enquadramentos sobre a mesma base =====
    const base = menuRow(menuId)[0];
    // multi esta em B: precisa da empresa A para editar o menu de A.
    await choose(multi, orgA);
    const pair = await Promise.all([upload(a, menuId, "COVER", await jpeg(800, 400)), upload(multi, menuId, "COVER", await jpeg(900, 300, "#d4ff24"))]);
    const outcomes = pair.map((r) => new URL(location(r), origin).searchParams.get("identidade")).sort();
    assert.ok(outcomes.includes("capa-salva"), JSON.stringify(outcomes));
    assert.ok(outcomes.every((o) => ["capa-salva", "conflito", "ocupado"].includes(o)), JSON.stringify(outcomes));
    const afterUploads = Number(menuRow(menuId)[0]);
    assert.ok(afterUploads >= Number(base) + 1 && afterUploads <= Number(base) + 2, "nenhuma escrita perdida ou duplicada");
    const one = await a.request(path);
    const two = await multi.request(path);
    const fieldsOne = formFields(one.html, 'name="part" value="COVER"');
    const fieldsTwo = formFields(two.html, 'name="part" value="COVER"');
    fieldsOne.set("focus_x", "0.1"); fieldsTwo.set("focus_x", "0.9");
    const raced = await Promise.all([a.request(path, fieldsOne), multi.request(path, fieldsTwo)]);
    const racedOutcomes = raced.map((r) => new URL(location(r), origin).searchParams.get("identidade")).sort();
    assert.deepEqual(racedOutcomes, ["conflito", "enquadramento-salvo"], "mesma base: um salva, outro recebe conflito");
    console.log(`PASS identidade M2.0: envios simultaneos (${outcomes.join(",")}) sem escrita perdida; enquadramentos sobre a mesma base -> um salvo, um conflito`);

    // ===== Server Actions de volta ao limite padrao de 1 MB =====
    const big = formFields((await a.request(path)).html, 'name="part" value="COVER"');
    big.set("padding", "x".repeat(2 * 1024 * 1024));
    const revisionBefore = menuRow(menuId)[0];
    const tooBig = await a.request(path, big);
    assert.ok(tooBig.response.status >= 400, `corpo de 2 MB numa Server Action deveria falhar (${tooBig.response.status})`);
    assert.equal(menuRow(menuId)[0], revisionBefore);
    console.log("PASS identidade M2.0: Server Actions recusam corpo de 2 MB (limite global padrao de 1 MB restaurado)");

    // ===== M2.1: foto obrigatoria em novas publicacoes; confirmacao com a identidade REVISADA; snapshot imutavel =====
    assert.equal(publications(menuId), 0, "identidade no rascunho nao publicou nada");
    const plainMenu = (await createMenu(users.a.client, { organizationId: orgA, idempotencyKey: newMenuIdempotencyKey("create") })).menu.id;
    menuIds.push(plainMenu);
    const oneButton = (url) => [{ position: 1, type: "WEBSITE", title: "Site", destinationUrl: url, visible: true }];
    assert.equal((await saveMenuDraft(users.a.client, { menuId: plainMenu, baseRevision: 1, content: { displayName: "Sem foto", description: null, theme: "LIGHT",
      buttons: oneButton("https://sem-foto.example.com/") } })).status, "CONFIRMED");
    assert.deepEqual(await publishMenu(users.a.client, { menuId: plainMenu, baseDraftRevision: 2, basePublicationRevision: 0, baseScopeRevision: 0,
      baseIdentityRevision: 1, baseLocationIdentityRevision: 0, idempotencyKey: newMenuIdempotencyKey("publish") }), { status: "ABORTED", reason: "NOT_PUBLISHABLE" }, "sem foto: PT422");
    const plainReview = await a.request(`/app/nfc/menus/${plainMenu}/publicar`);
    assert.ok(plainReview.html.includes('data-testid="impediment-profile"') && !plainReview.html.includes('data-testid="publish-form"'),
      "revisao sem foto mostra o impedimento e nao oferece confirmar");
    assert.equal(publications(plainMenu), 0);

    // Menu com foto e capa: texto e botao no rascunho, revisao pela tela, confirmacao com as revisoes apresentadas.
    const draftNow = Number(sql(`select draft_revision from public.nfc_menus where id='${menuId}';`).trim());
    assert.equal((await saveMenuDraft(users.a.client, { menuId, baseRevision: draftNow, content: { displayName: "Café Identidade", description: null,
      theme: "LIGHT", buttons: oneButton("https://identidade.example.com/") } })).status, "CONFIRMED");
    const review = await a.request(`${path}/publicar`);
    const identityRow = menuRow(menuId);
    assert.ok(review.html.includes('data-testid="review-identity"') && review.html.includes(`src="${path}/identidade/${identityRow[1]}"`), "revisao mostra a foto");
    const confirm = formFields(review.html, 'name="base_identity_revision"');
    assert.equal(confirm.get("base_identity_revision"), identityRow[0], "confirmacao carrega a identidade apresentada");
    confirm.set("confirmation", "confirm");
    // Identidade muda entre a revisao e a confirmacao (outra sessao ajusta o enquadramento): nada publicado.
    const coverFields = formFields((await multi.request(path)).html, 'name="part" value="COVER"');
    coverFields.set("zoom", "1.5");
    assert.ok(location(await multi.request(path, coverFields)).includes("identidade=enquadramento-salvo"));
    const stalePublish = await a.request(`${path}/publicar`, confirm);
    assert.ok(location(stalePublish).endsWith("/publicar?status=changed"), location(stalePublish));
    assert.equal(publications(menuId), 0, "identidade desatualizada: nada publicado");
    // Duas sessoes confirmam a MESMA revisao ao mesmo tempo: exatamente uma publicacao.
    const fresh = await a.request(`${path}/publicar`);
    const first = formFields(fresh.html, 'name="base_identity_revision"');
    const second = formFields((await multi.request(`${path}/publicar`)).html, 'name="base_identity_revision"');
    first.set("confirmation", "confirm"); second.set("confirmation", "confirm");
    const racedPublish = await Promise.all([a.request(`${path}/publicar`, first), multi.request(`${path}/publicar`, second)]);
    const racedTargets = racedPublish.map((r) => location(r)).sort();
    assert.equal(racedTargets.filter((target) => target.endsWith("?status=published")).length, 1, JSON.stringify(racedTargets));
    assert.ok(racedTargets.some((target) => target.endsWith("/publicar?status=changed")), JSON.stringify(racedTargets));
    assert.equal(publications(menuId), 1, "concorrencia: uma unica publicacao");
    const draftIdentity = sql(`select identity_revision||'|'||profile_asset_id||'|'||profile_zoom||'|'||coalesce(cover_asset_id::text,'-')||'|'||coalesce(cover_zoom::text,'-')
      from public.nfc_menus where id='${menuId}';`).trim();
    const snapshot = () => sql(`select identity_revision||'|'||profile_asset_id||'|'||profile_zoom||'|'||coalesce(cover_asset_id::text,'-')||'|'||coalesce(cover_zoom::text,'-')
      from public.nfc_menu_publications where menu_id='${menuId}';`).trim();
    assert.equal(snapshot(), draftIdentity, "snapshot = identidade revisada (foto, capa e enquadramento)");
    // Mudancas posteriores no rascunho nao alteram a publicacao.
    const later = formFields((await a.request(path)).html, 'name="part" value="PROFILE"');
    later.set("zoom", "3");
    assert.ok(location(await a.request(path, later)).includes("identidade=enquadramento-salvo"));
    assert.equal(snapshot(), draftIdentity, "snapshot imutavel apos mudar o rascunho");
    assert.equal(sql(`select count(*) from public.nfc_identity_assets where id in (select profile_asset_id from public.nfc_menu_publications where menu_id='${menuId}')
      and unreferenced_since is null;`).trim(), "1", "foto publicada continua referenciada");
    console.log("PASS identidade M2.1: sem foto nao publica (tela e API); confirmacao com a identidade revisada; identidade alterada => changed; confirmacoes simultaneas => 1 publicacao; snapshot = revisado e imutavel");
  } finally {
    // Limpeza local: publicacoes e referencias de identidade DESTES menus (proprietario, gatilhos de imutabilidade e de
    // guarda desligados so nesta transacao), linhas dos ativos deste gravador e objetos (agora orfaos) apagados por ele.
    if (menuIds.length) {
      const ids = menuIds.map((id) => `'${id}'`).join(",");
      sql(`begin; alter table public.nfc_menus disable trigger nfc_menus_guard;
        alter table public.nfc_menu_publications disable trigger nfc_menu_publications_immutable;
        alter table public.nfc_menu_publication_buttons disable trigger nfc_menu_publication_buttons_immutable;
        update public.nfc_menus set current_publication_id=null, publication_revision=0, profile_asset_id=null, profile_focus_x=null,
          profile_focus_y=null, profile_zoom=null, cover_asset_id=null, cover_focus_x=null, cover_focus_y=null, cover_zoom=null where id in (${ids});
        alter table public.nfc_menu_publication_location_identities disable trigger nfc_menu_publication_location_identities_immutable;
        delete from public.nfc_menu_publication_location_identities where publication_id in (select id from public.nfc_menu_publications where menu_id in (${ids}));
        alter table public.nfc_menu_publication_location_identities enable trigger nfc_menu_publication_location_identities_immutable;
        alter table public.nfc_menu_location_identities disable trigger nfc_menu_location_identities_guard;
        delete from public.nfc_menu_location_identities where menu_id in (${ids});
        alter table public.nfc_menu_location_identities enable trigger nfc_menu_location_identities_guard;
        delete from public.nfc_menu_publication_buttons where publication_id in (select id from public.nfc_menu_publications where menu_id in (${ids}));
        delete from public.nfc_menu_publications where menu_id in (${ids});
        alter table public.nfc_menu_publication_buttons enable trigger nfc_menu_publication_buttons_immutable;
        alter table public.nfc_menu_publications enable trigger nfc_menu_publications_immutable;
        alter table public.nfc_menus enable trigger nfc_menus_guard; commit;`);
    }
    sql(`delete from public.nfc_identity_assets where organization_id in ('${orgA}','${orgB}')
      and master_object in (select name from storage.objects where bucket_id='${bucket}' and owner_id='${writerId}');`);
    const leftovers = sql(`select name from storage.objects where bucket_id='${bucket}' and owner_id='${writerId}';`).trim().split("\n").filter(Boolean);
    if (leftovers.length) await writerClient.storage.from(bucket).remove(leftovers);
    assert.equal(objects(), 0, "Limpeza de objetos do M2.0 incompleta");
  }
}
