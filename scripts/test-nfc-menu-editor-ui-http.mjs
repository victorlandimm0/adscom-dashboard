// Somente fixtures do harness local (V12, incremento 3.1): estrutura e hierarquia do editor do Menu Digital.
// Fixtures identificáveis ("V12E …"), limpeza em finally e conferência de que os dados fora das empresas de teste
// continuam idênticos. Valida o HTML do servidor: folha única, selos, ações ligadas ao formulário, campos de botões
// recolhidos presentes, tipo em rádios, bloco de situação com a prévia SALVA, erros acessíveis (D3) e diálogo do D4.
import assert from "node:assert/strict";
import { createMenu, newMenuIdempotencyKey, publishMenu, saveMenuDraft } from "../src/lib/nfc/menus.ts";

export async function testNfcMenuEditorStructureUi({ users, orgA, orgB, sql, login, formFields, choose }) {
  const admin = users.admin.client;
  const organizations = `'${orgA}','${orgB}'`;
  const menuIds = [];
  const outside = () => sql(`select (select count(*) from public.nfc_menus where organization_id not in (${organizations}))||'|'||
    (select count(*) from public.nfc_menu_publications where organization_id not in (${organizations}));`).trim();
  const before = outside();
  const plain = (html) => html.replaceAll("<!-- -->", "").replaceAll("&quot;", '"');
  const success = (result) => { assert.equal(result.error?.code ?? null, null, JSON.stringify(result.error)); return result.data; };
  const button = (title, destinationUrl, visible = true, type = "WEBSITE") => ({ position: 1, type, title, destinationUrl, visible });
  // Posições 1..n pela ordem (o banco recusa posições repetidas).
  const positioned = (content) => ({ ...content, buttons: content.buttons.map((b, i) => ({ ...b, position: i + 1 })) });
  const newMenu = async (content, publish) => {
    const created = await createMenu(admin, { organizationId: orgA, idempotencyKey: newMenuIdempotencyKey("create") });
    assert.equal(created.status, "CONFIRMED");
    const menuId = created.menu.id;
    menuIds.push(menuId);
    if (content) {
      const draft = success(await admin.from("nfc_menus").select("draft_revision").eq("id", menuId).single());
      assert.equal((await saveMenuDraft(admin, { menuId, baseRevision: draft.draft_revision, content: positioned(content) })).status, "CONFIRMED");
    }
    if (publish) {
      const m = success(await admin.from("nfc_menus").select("draft_revision, publication_revision, scope_revision").eq("id", menuId).single());
      assert.equal((await publishMenu(admin, { menuId, baseDraftRevision: m.draft_revision, basePublicationRevision: m.publication_revision,
        baseScopeRevision: m.scope_revision, idempotencyKey: newMenuIdempotencyKey("publish") })).status, "CONFIRMED");
    }
    return menuId;
  };
  const save = async (menuId, content) => {
    const draft = success(await admin.from("nfc_menus").select("draft_revision").eq("id", menuId).single());
    assert.equal((await saveMenuDraft(admin, { menuId, baseRevision: draft.draft_revision, content: positioned(content) })).status, "CONFIRMED");
  };

  try {
    const client = await login(users.a);
    await choose(client, orgA);
    const page = async (menuId) => {
      const { response, html } = await client.request(`/app/nfc/menus/${menuId}`);
      assert.equal(response.status, 200);
      return plain(html);
    };
    const badges = (html) => (html.match(/data-testid="editor-badges"[^>]*>([\s\S]*?)<\/div>/) ?? [])[1] ?? "";

    // ===== Menu nunca publicado: selos, folha única, Identidade antes de Botões, ações ligadas ao formulário =====
    const draftOnly = await newMenu({ displayName: "V12E Rascunho", description: null, theme: "LIGHT",
      buttons: [button("V12E Site", "https://v12e-site.example.com/"), button("V12E Cardápio", "https://v12e-menu.example.com/", false, "FOOD_MENU")] }, false);
    let html = await page(draftOnly);
    assert.ok(badges(html).includes("Nunca publicado") && !badges(html).includes(">Publicado<"), "selo nunca publicado");
    assert.ok(html.includes('id="menu-editor-form"') && html.includes('data-testid="menu-editor-form"'), "formulário identificado");
    assert.ok((html.match(/form="menu-editor-form"/g) ?? []).length >= 2, "Salvar rascunho no cabeçalho e na barra do celular, ligados ao formulário");
    assert.ok(html.indexOf('id="identity-title"') < html.indexOf('id="buttons-title"'), "Identidade antes de Botões");
    assert.ok(html.includes("V12E Rascunho</h1>") || /<h1[^>]*>V12E Rascunho<\/h1>/.test(html), "h1 com o nome salvo");
    assert.ok(html.includes(`href="/app/nfc/menus/${draftOnly}/publicar"`), "rascunho salvo: Revisar e publicar é link");
    assert.ok(/data-testid="counter-name"[^>]*>13\/80</.test(html), "contador do nome pelo servidor (\"V12E Rascunho\" = 13 pontos de código)");
    // Botões recolhidos: campos continuam no HTML (testes de conflito/erro e foco dependem disso).
    assert.ok(html.includes('id="button-1-title"') && html.includes('value="V12E Cardápio"') && html.includes('value="https://v12e-menu.example.com/"'),
      "campos do botão recolhido presentes");
    assert.ok(/id="button-1-body"[^>]*hidden/.test(html) || /hidden[^>]*id="button-1-body"/.test(html), "linha recolhida por padrão");
    assert.ok(/value="FOOD_MENU"[^>]*checked|checked[^>]*value="FOOD_MENU"/.test(html), "tipo salvo marcado nos rádios");
    assert.ok(html.includes('aria-label="Subir o botão nº 2"') && html.includes('aria-label="Editar o botão nº 1"'), "controles nomeados");
    // Bloco de situação com a prévia SALVA, testids preservados.
    for (const id of ["draft-situation", "editor-states", "state-local", "state-published", "dirty-state", "button-count", "notices"]) {
      assert.ok(html.includes(`data-testid="${id}"`), `testid preservado: ${id}`);
    }
    assert.ok(html.includes("Alterações ainda não salvas não aparecem aqui."), "prévia comunica que só mostra o rascunho salvo");
    assert.ok(html.includes('data-testid="leave-dialog"'), "diálogo do D4 presente (fechado)");
    assert.ok(!/Pix|Wi-?Fi/i.test(html.replace(/<script[\s\S]*?<\/script>/g, "")), "Pix e Wi-Fi fora da interface");
    console.log("PASS editor 3.1: folha única, Identidade antes de Botões, selos, ações ligadas ao formulário, campos recolhidos no HTML, prévia salva");

    // ===== Publicado igual e com alterações pendentes =====
    const published = await newMenu({ displayName: "V12E Publicado", description: "Descrição", theme: "DARK",
      buttons: [button("V12E Link", "https://v12e-pub.example.com/")] }, true);
    html = await page(published);
    assert.ok(badges(html).includes("Publicado") && !badges(html).includes("Alterações pendentes"), "publicado e igual");
    await save(published, { displayName: "V12E Publicado", description: "Descrição nova", theme: "DARK", buttons: [button("V12E Link", "https://v12e-pub.example.com/")] });
    html = await page(published);
    assert.ok(badges(html).includes("Publicado") && badges(html).includes("Alterações pendentes"), "alterações pendentes");
    console.log("PASS editor 3.1: selos Publicado e Alterações pendentes com o vocabulário da V11");

    // ===== D3: erros acessíveis no HTML do servidor (envio sem JavaScript) =====
    // HTML BRUTO: o campo "content" leva JSON com &quot; (o texto "limpo" corromperia o valor).
    const fields = formFields((await client.request(`/app/nfc/menus/${draftOnly}`)).html, 'name="content"');
    const form = new FormData();
    for (const [key, value] of fields) form.set(key, value);
    form.set("content", JSON.stringify({ displayName: "V12E Rascunho", description: "", theme: "LIGHT",
      buttons: [{ type: "WEBSITE", title: "V12E Site", destinationUrl: "https://v12e-site.example.com/", visible: true },
        { type: "FOOD_MENU", title: "V12E Cardápio", destinationUrl: "http://inseguro-v12e.example.com/", visible: false }] }));
    const invalid = plain((await client.request(`/app/nfc/menus/${draftOnly}`, form)).html);
    assert.ok(invalid.includes("Alguns campos estão inválidos"), "mensagem atual preservada");
    assert.ok(invalid.includes('id="editor-errors"') && invalid.includes('href="#button-1-url"'), "resumo de erros com link para o campo");
    assert.ok(/id="button-1-url"[^>]*aria-invalid="true"|aria-invalid="true"[^>]*id="button-1-url"/.test(invalid), "campo marcado como inválido");
    assert.ok(!/id="button-1-body"[^>]*hidden/.test(invalid), "linha com erro aberta");
    assert.ok(invalid.includes('value="http://inseguro-v12e.example.com/"'), "texto digitado preservado");
    console.log("PASS editor 3.1: erros com resumo, aria-invalid, linha aberta e texto preservado");
  } catch (error) {
    // Diagnóstico seguro: só mensagens de asserção desta suíte (fixtures locais), nunca erros SDK/CLI.
    console.error(error?.code === "ERR_ASSERTION" ? `FAIL editor 3.1: ${String(error.message).slice(0, 400)}` : `FAIL editor 3.1: ${error?.name ?? "erro"}`);
    throw error;
  } finally {
    const menus = menuIds.map(id => `'${id}'`).join(",") || "null";
    sql(`begin;
      alter table public.nfc_menus disable trigger nfc_menus_guard;
      alter table public.nfc_menu_publications disable trigger nfc_menu_publications_immutable;
      alter table public.nfc_menu_publication_buttons disable trigger nfc_menu_publication_buttons_immutable;
      update public.nfc_menus set current_publication_id = null, publication_revision = 0 where id in (${menus});
      delete from public.nfc_menu_publication_buttons where publication_id in (select id from public.nfc_menu_publications where menu_id in (${menus}));
      delete from public.nfc_menu_publications where menu_id in (${menus});
      delete from public.nfc_menu_draft_buttons where menu_id in (${menus});
      delete from public.nfc_menus where id in (${menus});
      alter table public.nfc_menu_publication_buttons enable trigger nfc_menu_publication_buttons_immutable;
      alter table public.nfc_menu_publications enable trigger nfc_menu_publications_immutable;
      alter table public.nfc_menus enable trigger nfc_menus_guard;
      commit;`);
    assert.equal(sql(`select count(*) from public.nfc_menus where id in (${menus});`).trim(), "0");
    assert.equal(outside(), before, "Dados fora das empresas de teste intactos");
    console.log("Fixtures do editor 3.1 (V12E) removidas; dados preexistentes intactos.");
  }
}
