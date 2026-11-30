// Somente fixtures do harness local (08B/08C). Telas com placas em modo MENU, pagina publica real em /p/{codigo}
// (somente a publicacao vigente, bloqueios revalidados a cada acesso) e impacto de bloqueios na tela do ADMIN (C9).
import assert from "node:assert/strict";
import { ensureMenuPhoto, locationIdentityBase } from "./test-identity-fixture.mjs";
import { randomBytes } from "node:crypto";
import { createMenu, newMenuIdempotencyKey, publishMenu, saveMenuDraft } from "../src/lib/nfc/menus.ts";
import { configurePlateMenu, newPlateMenuIdempotencyKey } from "../src/lib/nfc/plate-menu-configuration.ts";
import { activatePlate, newActivationKey } from "../src/lib/nfc/plate-lifecycle.ts";
import { blockDestination, newDestinationBlockKey, newDestinationUnblockKey, unblockDestination } from "../src/lib/nfc/plate-blocks.ts";
import { createHash } from "node:crypto";
import { unavailableBody } from "../src/lib/nfc/public-resolver-response.ts";

const origin = "http://127.0.0.1:3106";
const reason = "Golpe reportado no destino";

export async function testNfcPlateMenuUi({ users, orgA, sql, login, choose }) {
  const admin = users.admin.client;
  const menuName = "Menu UI 08C";
  const created = await createMenu(admin, { organizationId: orgA, idempotencyKey: newMenuIdempotencyKey("create") });
  assert.equal(created.status, "CONFIRMED");
  const menuId = created.menu.id;
  const plateCodes = [];
  const blockIds = [];
  const button = (position, title, destinationUrl, visible = true) => ({ position, type: position === 2 ? "SCHEDULING" : "WEBSITE", title, destinationUrl, visible });
  const publish = async (displayName, theme, buttons) => {
    const menu = success(await admin.from("nfc_menus").select("draft_revision, publication_revision, scope_revision").eq("id", menuId).single());
    assert.equal((await saveMenuDraft(admin, { menuId, baseRevision: menu.draft_revision, content: { displayName, description: "Cardápio e reservas", theme, buttons } })).status, "CONFIRMED");
    const published = await publishMenu(admin, { menuId, baseDraftRevision: menu.draft_revision + 1, basePublicationRevision: menu.publication_revision,
      baseScopeRevision: menu.scope_revision, baseIdentityRevision: ensureMenuPhoto(sql, menuId), baseLocationIdentityRevision: locationIdentityBase(sql, menuId), idempotencyKey: newMenuIdempotencyKey("publish") });
    assert.equal(published.status, "CONFIRMED", JSON.stringify(published));
  };
  const success = (result) => { assert.equal(result.error?.code ?? null, null); return result.data; };
  const fetchPublic = (code, method = "GET") => fetch(`${origin}/p/${code}`, { method, redirect: "manual", headers: { "Accept-Encoding": "identity" } });
  // GET e HEAD: mesmos cabecalhos, exceto os de transferencia/conexao controlados pelo framework (como no resolver DIRECT).
  const framing = new Set(["content-length", "transfer-encoding", "date", "connection", "keep-alive"]);
  // Etapa 3 ("Chegada"): o nonce do script proprio na CSP muda a cada resposta; o resto da politica e identico.
  const comparable = (response) => [...response.headers].filter(([name]) => !framing.has(name))
    .map(([name, value]) => [name, value.replace(/'nonce-[A-Za-z0-9+/=]+'/g, "'nonce-N'")]).sort(([a], [b]) => a.localeCompare(b));
  const expectSameHeaders = async (code, status, label) => {
    const [get, head] = [await fetchPublic(code), await fetchPublic(code, "HEAD")];
    assert.equal(get.status, status, label); assert.equal(head.status, status, label);
    assert.deepEqual(comparable(head), comparable(get), `${label}: GET e HEAD com os mesmos cabecalhos`);
    assert.equal(await head.text(), "", `${label}: HEAD sem corpo`);
    return get.text();
  };
  try {
    await publish(menuName, "LIGHT", [button(1, "Site", "https://ui-menu.example.com/"), button(2, "Agenda", "https://ui-agenda.example.com/"),
      button(3, "Oculto", "https://ui-oculto.example.com/", false)]);
    const insertPlate = (status) => {
      const code = randomBytes(16).toString("base64url");
      plateCodes.push(code);
      return sql(`insert into public.nfc_plates(organization_id,public_code,status,created_by)
        values ('${orgA}','${code}','${status}','${users.admin.id}') returning id;`).trim().split("\n")[0];
    };
    const prepared = insertPlate("PREPARED");
    const inactive = insertPlate("INACTIVE");
    for (const plateId of [prepared, inactive]) {
      const result = await configurePlateMenu(admin, { plateId, baseRevision: 0, menuId, idempotencyKey: newPlateMenuIdempotencyKey() });
      assert.equal(result.status, "CONFIRMED", JSON.stringify(result));
    }

    // ADMIN: o menu aparece e a ativacao/reativacao em MENU esta disponivel (C2), com o menu na revisao.
    const adminBrowser = await login(users.admin);
    const company = (await adminBrowser.request(`/admin/empresas/${orgA}`)).html.replaceAll("<!-- -->", "");
    assert.ok(company.includes(`Menu Digital — ${menuName} (revisão 1)`), "Admin ve o menu vigente da placa");
    assert.ok(!company.includes("activation-menu-note") && !company.includes("Página pública do menu ainda não disponível"), "sem a barreira do 08B");
    assert.ok(company.includes("Somente placas ativas respondem no endereço público.") && !company.includes("O endereço público da placa ainda não está disponível"),
      "texto do cadastro atualizado");
    // CLIENTE A: lista e detalhe em leitura.
    const client = await login(users.a);
    await choose(client, orgA);
    const list = (await client.request("/app/nfc")).html;
    assert.ok(list.includes(`Menu Digital — ${menuName}`) && !list.includes("plate-menu-note"));
    const detail = await client.request(`/app/nfc/${prepared}`);
    assert.match(detail.html, /data-testid="current-mode"[^>]*>Menu Digital</);
    assert.ok(detail.html.includes('data-testid="current-menu-note"') && detail.html.includes("destinos bloqueados são omitidos a cada acesso"));
    console.log("PASS telas 08C: admin, lista e detalhe exibem MENU; ativacao em MENU liberada; aviso do 08B removido");

    // Placa PREPARED em MENU ainda nao e publica.
    assert.equal((await fetchPublic(plateCodes[0])).status, 404);
    const activated = await activatePlate(admin, { plateId: prepared, expectedStatus: "PREPARED", baseConfigurationRevision: 1, idempotencyKey: newActivationKey() });
    assert.equal(activated.status, "CONFIRMED", JSON.stringify(activated));

    // Pagina publica: 200, publicacao vigente, somente visiveis, sem dados internos, cabecalhos e HEAD coerentes.
    const page = await fetchPublic(plateCodes[0]);
    const html = await page.text();
    assert.equal(page.status, 200);
    for (const [name, value] of [["cache-control", "no-store"], ["referrer-policy", "no-referrer"], ["x-robots-tag", "noindex, nofollow"],
      ["x-content-type-options", "nosniff"], ["content-type", "text/html; charset=utf-8"]]) {
      assert.equal(page.headers.get(name), value, name);
    }
    assert.equal(page.headers.get("set-cookie"), null); assert.equal(page.headers.get("location"), null);
    // M3.2: CSP da propria resposta (hash de cada bloco <style> servido), imagens e fontes so da propria origem.
    const styleHashes = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => `'sha256-${createHash("sha256").update(m[1], "utf8").digest("base64")}'`).join(" ");
    assert.equal(page.headers.get("content-security-policy"), `default-src 'none'; style-src ${styleHashes}; img-src 'self'; font-src 'self'; script-src 'nonce-${html.match(/nonce="([^"]+)"/)[1]}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
    assert.ok(html.includes(`<h1>${menuName}</h1>`) && html.includes("Powered by <b>ADSCOM</b>") && html.includes('<body class="light">'));
    assert.ok(html.includes('href="https://ui-menu.example.com/"') && html.includes('href="https://ui-agenda.example.com/"'));
    assert.ok(!html.includes("ui-oculto") && !html.includes("Oculto"), "botao oculto nunca enviado");
    assert.ok(!html.includes(menuId) && !html.includes(prepared) && !html.includes(users.admin.id) && !html.replaceAll(`/p/${plateCodes[0]}/imagem/`, "").includes(plateCodes[0]), "sem identificadores (o codigo so nas URLs das imagens da propria placa)");
    assert.ok(!/<script/i.test(html.replace(/<script src="\/menu\/extras\.[0-9a-f]{12}\.js" integrity="sha384-[A-Za-z0-9+\/=]+" nonce="[A-Za-z0-9+\/=]+" defer><\/script>/g, "")), "somente o script proprio (nonce + integridade)");
    await expectSameHeaders(plateCodes[0], 200, "menu 200");
    assert.equal((await fetch(`${origin}/p/${plateCodes[0]}?menu=${menuId}&preview=true`, { redirect: "manual" })).status, 200, "query ignorada");
    assert.equal((await fetchPublic(plateCodes[1])).status, 404, "placa INACTIVE em MENU nao e publica");

    // Bloqueio revalidado a cada acesso; todos bloqueados => 404 neutro; desbloqueio restaura sem nova publicacao.
    const block = async (url) => {
      const result = await blockDestination(admin, { organizationId: orgA, destinationUrl: url, idempotencyKey: newDestinationBlockKey(), reason });
      assert.equal(result.status, "CONFIRMED", JSON.stringify(result));
      blockIds.push(result.blockId);
      return result;
    };
    const blockedAgenda = await block("https://ui-agenda.example.com/");
    const afterBlock = await (await fetchPublic(plateCodes[0])).text();
    assert.ok(afterBlock.includes("ui-menu.example.com") && !afterBlock.includes("ui-agenda"), "botao bloqueado omitido no proximo acesso");
    // C9 na tela do ADMIN: registro historico x contagem atual (DIRECT e MENU, todos os estados).
    const adminAfter = (await adminBrowser.request(`/admin/empresas/${orgA}`)).html.replaceAll("<!-- -->", "");
    assert.ok(adminAfter.includes("Placas afetadas no bloqueio (registro histórico)") && adminAfter.includes("Placas com este destino agora (direto e Menu Digital)"));
    const nowList = adminAfter.match(/data-testid="destination-block-affected-now">([^<]*)</)?.[1] ?? "";
    assert.ok(nowList.includes(plateCodes[0]) && nowList.includes(plateCodes[1]), `placas em MENU no impacto atual: ${nowList}`);
    assert.match(adminAfter, /data-testid="destination-block-affected-at-apply">2</, "registro historico do bloqueio: 2 placas (ACTIVE e INACTIVE)");
    await block("https://ui-menu.example.com/");
    assert.equal(await expectSameHeaders(plateCodes[0], 404, "menu sem botao utilizavel"), unavailableBody, "indisponibilidade neutra identica");
    const released = await unblockDestination(admin, { organizationId: orgA, expectedBlockId: blockedAgenda.blockId,
      idempotencyKey: newDestinationUnblockKey(), reason: "Analise concluida sem risco" });
    assert.equal(released.status, "CONFIRMED");
    const restored = await (await fetchPublic(plateCodes[0])).text();
    assert.ok(restored.includes("ui-agenda.example.com") && !restored.includes("ui-menu.example.com"), "desbloqueio restaura; o outro segue bloqueado");

    // Nova publicacao (tema escuro) substitui a anterior inteira no proximo acesso.
    await publish("Menu UI 08C v2", "DARK", [button(1, "Novo", "https://ui-novo.example.com/")]);
    const v2 = await (await fetchPublic(plateCodes[0])).text();
    assert.ok(v2.includes("<h1>Menu UI 08C v2</h1>") && v2.includes('<body class="dark">') && !v2.includes("ui-agenda"), "publicacao vigente nova, sem mistura");
    console.log("PASS pagina publica 08C: 200 com publicacao vigente, cabecalhos/CSP/HEAD, sem ocultos ou identificadores; bloqueio revalidado por acesso; 404 neutro sem botao; C9 na tela do ADMIN");
  } finally {
    const plates = plateCodes.map(code => `'${code}'`).join(",") || "''";
    sql(`begin;
      alter table public.nfc_security_blocks disable trigger nfc_security_blocks_guard;
      delete from public.nfc_security_blocks where organization_id = '${orgA}' and destination_url like 'https://ui-%';
      alter table public.nfc_security_blocks enable trigger nfc_security_blocks_guard;
      alter table public.nfc_plate_status_transitions disable trigger nfc_plate_status_transitions_immutable;
      delete from public.nfc_plate_status_transitions where plate_id in (select id from public.nfc_plates where public_code in (${plates}));
      alter table public.nfc_plate_status_transitions enable trigger nfc_plate_status_transitions_immutable;
      alter table public.nfc_plate_configurations disable trigger nfc_plate_configurations_immutable;
      update public.nfc_plates set current_configuration_id = null, configuration_revision = 0 where public_code in (${plates});
      delete from public.nfc_plate_configurations where plate_id in (select id from public.nfc_plates where public_code in (${plates}));
      alter table public.nfc_plate_configurations enable trigger nfc_plate_configurations_immutable;
      delete from public.nfc_plates where public_code in (${plates});
      alter table public.nfc_menus disable trigger nfc_menus_guard;
      alter table public.nfc_menu_publications disable trigger nfc_menu_publications_immutable;
      alter table public.nfc_menu_publication_buttons disable trigger nfc_menu_publication_buttons_immutable;
      update public.nfc_menus set current_publication_id = null, publication_revision = 0 where id = '${menuId}';
      delete from public.nfc_menu_publication_buttons where publication_id in (select id from public.nfc_menu_publications where menu_id = '${menuId}');
      delete from public.nfc_menu_publications where menu_id = '${menuId}';
      delete from public.nfc_menu_draft_buttons where menu_id = '${menuId}';
      delete from public.nfc_menus where id = '${menuId}';
      alter table public.nfc_menu_publication_buttons enable trigger nfc_menu_publication_buttons_immutable;
      alter table public.nfc_menu_publications enable trigger nfc_menu_publications_immutable;
      alter table public.nfc_menus enable trigger nfc_menus_guard;
      commit;`);
    assert.equal(sql(`select (select count(*) from public.nfc_plates where public_code in (${plates})) + (select count(*) from public.nfc_menus where id = '${menuId}')
      + (select count(*) from public.nfc_security_blocks where organization_id = '${orgA}' and destination_url like 'https://ui-%');`).trim(), "0");
    console.log("Fixtures de placas em MENU (UI) removidas do banco local.");
  }
}
