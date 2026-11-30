// Chamado apenas pelo harness local (test-rls-api.mjs): JWTs reais do Auth local, PostgREST local e os
// proprios modulos de servidor. Incremento 08A: menus, rascunhos e publicacoes. Sem env ou credenciais proprias.
import assert from "node:assert/strict";
import { ensureMenuPhoto, locationIdentityBase } from "./test-identity-fixture.mjs";
import { isMenuText, menuTextLength } from "../src/lib/nfc/menu-text.ts";
import { createMenu, newMenuIdempotencyKey, publishMenu, saveMenuDraft } from "../src/lib/nfc/menus.ts";

const cp = (...points) => String.fromCodePoint(...points);
const hex = (value) => Buffer.from(value, "utf8").toString("hex");

// Equivalencia da regra de texto: mesmo veredito, mesma contagem e mesma normalizacao NFC no TS e no PostgreSQL.
function unicodeCorpus() {
  const special = [0x01, 0x09, 0x0a, 0x0d, 0x1f, 0x20, 0x21, 0x7e, 0x7f, 0x80, 0x85, 0x9f, 0xa0, 0xa1, 0xe9, 0x0301, 0x061b, 0x061c,
    0x061d, 0x1680, 0x1100, 0x1161, 0x2000, 0x200a, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0x2010, 0x2027, 0x2028, 0x2029, 0x202a,
    0x202e, 0x202f, 0x2030, 0x205f, 0x2060, 0x2064, 0x2065, 0x2066, 0x2069, 0x206a, 0x2126, 0x212b, 0x3000, 0x3001, 0xac00, 0xf900,
    0xfb01, 0xfeff, 0xfffd, 0x1f355, 0x1f468, 0x1f3fd, 0x1f1e7, 0x10ffff, 0xe000];
  const values = [];
  for (const point of special) {
    const c = cp(point);
    values.push(c, `a${c}`, `${c}a`, `a${c}b`, `${c}${c}`);
  }
  values.push(`Cafe${cp(0x301)}`, "Café", cp(0x1100, 0x1161), cp(0x41, 0x30a), cp(0x212b), "a".repeat(80), "a".repeat(81),
    cp(0x1f355).repeat(80), cp(0x1f355).repeat(81), `${cp(0xe9)}`.repeat(80), `e${cp(0x301)}`.repeat(40), cp(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467),
    `${cp(0x1f1e7, 0x1f1f7)} Brasil`, " ", "");
  // Amostra pseudoaleatoria DETERMINISTICA (semente fixa: resultado reproduzivel), BMP e planos
  // suplementares, sem surrogates, 1-6 pontos por texto.
  let seed = 0x08a;
  const next = (min, max) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return min + (seed % (max - min)); };
  for (let i = 0; i < 400; i += 1) {
    const points = Array.from({ length: next(1, 7) }, () => {
      const plane = next(0, 10);
      let point = plane < 7 ? next(1, 0x10000) : next(0x10000, 0x110000);
      if (point >= 0xd800 && point <= 0xdfff) point = 0x41;
      return point;
    });
    values.push(cp(...points));
  }
  return values;
}

function assertUnicodeEquivalence(sql) {
  const values = unicodeCorpus();
  const rows = values.map((value, index) => `(${index},'${hex(value)}')`).join(",");
  const output = sql(`select string_agg(i || '|' || nfc_private.is_menu_text(s, 80)::text || '|' || char_length(s) || '|'
      || encode(convert_to(normalize(s, NFC), 'UTF8'), 'hex'), chr(10) order by i)
    from (select i, convert_from(decode(h, 'hex'), 'UTF8') s from (values ${rows}) v(i, h)) t;`).trim().split("\n");
  assert.equal(output.length, values.length);
  let accepted = 0;
  for (const line of output) {
    const [index, verdict, length, normalized] = line.split("|");
    const value = values[Number(index)];
    assert.equal(isMenuText(value, 80), verdict === "true", `veredito divergente para ${hex(value)}`);
    assert.equal(menuTextLength(value), Number(length), `contagem divergente para ${hex(value)}`);
    assert.equal(hex(value.normalize("NFC")), normalized, `NFC divergente para ${hex(value)}`);
    if (verdict === "true") accepted += 1;
  }
  // Nao representaveis no PostgreSQL (UTF-8): o TS recusa antes de enviar.
  assert.equal(isMenuText(`a${cp(0)}b`, 80), false);
  assert.equal(isMenuText(`a${String.fromCharCode(0xd800)}b`, 80), false);
  return { total: values.length, accepted };
}

export async function testNfcMenus({ users, orgA, orgB, anonymous, sql }) {
  const admin = users.admin.client;
  const success = (result) => { assert.equal(result.error?.code ?? null, null, "Operacao autorizada falhou"); return result.data; };
  const denied = (result) => assert.equal(result.error?.code, "42501", "Esperado bloqueio por grants/RLS");
  const timed = async (promise) => { const t = Date.now(); const result = await promise; return { result, ms: Date.now() - t }; };
  const website = (position, destinationUrl, visible = true, title = `Botao ${position}`) =>
    ({ position, type: "WEBSITE", title, destinationUrl, visible });
  const draft = (buttons, displayName = "Café Central") => ({ displayName, description: null, theme: "DARK", buttons });
  const save = (user, menuId, baseRevision, content) => saveMenuDraft(users[user].client, { menuId, baseRevision, content });
  // Sem placas associadas neste teste: alcance 0 (o alcance e testado em test-nfc-plate-menu-api.mjs, 08B).
  const publish = (user, menuId, baseDraftRevision, basePublicationRevision, idempotencyKey = newMenuIdempotencyKey("publish"),
    baseScopeRevision = 0) => publishMenu(users[user].client, { menuId, baseDraftRevision, basePublicationRevision, baseScopeRevision,
    baseIdentityRevision: ensureMenuPhoto(sql, menuId), baseLocationIdentityRevision: locationIdentityBase(sql, menuId), idempotencyKey });

  const equivalence = assertUnicodeEquivalence(sql);
  console.log(`PASS menus: regra de texto equivalente TS x PostgreSQL em ${equivalence.total} textos (${equivalence.accepted} aceitos): veredito, pontos de codigo e NFC`);

  // Criacao idempotente, inclusive com pedidos simultaneos de mesma chave.
  const createKey = newMenuIdempotencyKey("create");
  const created = await Promise.all(["a", "a", "a"].map(() => createMenu(users.a.client, { organizationId: orgA, idempotencyKey: createKey })));
  assert.ok(created.every(r => r.status === "CONFIRMED" && r.menu.id === created[0].menu.id), JSON.stringify(created));
  assert.equal(created.filter(r => r.outcome === "COMMITTED").length, 1);
  const menuA = created[0].menu;
  assert.deepEqual(await createMenu(users.b.client, { organizationId: orgA, idempotencyKey: newMenuIdempotencyKey("create") }), { status: "ABORTED", reason: "FORBIDDEN" });
  assert.deepEqual(await createMenu(users.a.client, { organizationId: orgA, idempotencyKey: createKey }).then(r => r.outcome), "IDEMPOTENT_REPLAY");
  const menuB = (await createMenu(users.b.client, { organizationId: orgB, idempotencyKey: newMenuIdempotencyKey("create") })).menu;
  console.log("PASS menus: criacao idempotente (3 pedidos simultaneos, 1 commit), CLIENTE B negado em A");

  // Rascunho incompleto (D3), validacao no banco contornando o modulo; WhatsApp ainda indisponivel (Google liberado no 08F.1).
  const incomplete = await save("a", menuA.id, 1, draft([website(4, null, false, null)], null));
  assert.equal(incomplete.status, "CONFIRMED"); assert.equal(incomplete.menu.draftRevision, 2);
  const raw = (content) => users.a.client.rpc("nfc_save_menu_draft", { menu_id: menuA.id, base_revision: 2, content });
  for (const content of [draft([{ position: 1, type: "WHATSAPP", title: null, destinationUrl: null, visible: false }]),
    draft([website(1, "https://loja.example.com/")], `Cafe${cp(0x301)}`), draft([website(1, "https://loja.example.com/")], `Loja${cp(0x202e)}`),
    draft([website(1, "http://loja.example.com/")]), draft(Array.from({ length: 11 }, (_, i) => website((i % 10) + 1, null, false)))]) {
    assert.equal((await raw(content)).error?.code, "22023", JSON.stringify(content).slice(0, 80));
  }
  assert.deepEqual(await publish("a", menuA.id, 2, 0), { status: "ABORTED", reason: "NOT_PUBLISHABLE" });
  console.log("PASS menus: rascunho incompleto aceito; WhatsApp (indisponivel), NFD, bidi, http e 11 botoes recusados pelo banco; incompleto nao publica");

  // Concorrencia real: salvamentos simultaneos de dez botoes sobre a mesma base (um vence).
  const ten = (tag) => draft(Array.from({ length: 10 }, (_, i) => website(i + 1, `https://${tag}.example.com/${i + 1}`, i < 2)));
  const racers = ["a", "multi", "admin", "admin2"];
  const saves = await Promise.all(racers.map(user => timed(save(user, menuA.id, 2, ten(`race-${user}`)))));
  const saveWinners = saves.filter(r => r.result.status === "CONFIRMED");
  assert.equal(saveWinners.length, 1, JSON.stringify(saves));
  assert.ok(saves.filter(r => r.result.status !== "CONFIRMED").every(r => r.result.reason === "REVISION_CONFLICT"));
  assert.ok(saves.every(r => r.ms < 5000), `respostas imediatas: ${saves.map(r => r.ms).join(",")} ms`);
  const buttons = success(await admin.from("nfc_menu_draft_buttons").select("position, destination_url").eq("menu_id", menuA.id).order("position"));
  assert.equal(buttons.length, 10);
  assert.equal(new Set(buttons.map(b => new URL(b.destination_url).host)).size, 1, "um unico conjunto, sem mistura entre editores");
  console.log("PASS menus: 4 salvamentos simultaneos de 10 botoes -> 1 commit, demais REVISION_CONFLICT imediato, sem mistura nem 11o botao");

  // Publicacoes simultaneas da mesma base (chaves distintas): exatamente uma publica.
  const publishes = await Promise.all(racers.map(user => timed(publish(user, menuA.id, 3, 0))));
  const pubWinners = publishes.filter(r => r.result.status === "CONFIRMED");
  assert.equal(pubWinners.length, 1, JSON.stringify(publishes));
  assert.ok(publishes.filter(r => r.result.status !== "CONFIRMED").every(r => r.result.reason === "REVISION_CONFLICT"), JSON.stringify(publishes));
  const firstPublication = pubWinners[0].result;
  assert.equal(firstPublication.menu.publicationRevision, 1);
  const published = success(await admin.from("nfc_menu_publication_buttons").select("position, visible").eq("publication_id", firstPublication.publicationId));
  assert.equal(published.length, 10); assert.equal(published.filter(b => b.visible).length, 2);
  console.log("PASS menus: 4 publicacoes simultaneas -> 1 publicacao (10 botoes, 8 ocultos copiados), demais REVISION_CONFLICT");

  // Resposta perdida na publicacao: reenviar a MESMA chave reconcilia sem duplicar.
  const s4 = await save("a", menuA.id, 3, draft([website(1, "https://cafe.example.com/")]));
  assert.equal(s4.menu.draftRevision, 4);
  const lostKey = newMenuIdempotencyKey("publish");
  const controller = new AbortController();
  const lost = await publishMenu({ rpc: (fn, args) => { const p = admin.rpc(fn, args).abortSignal(controller.signal); controller.abort(); return p; } },
    { menuId: menuA.id, baseDraftRevision: 4, basePublicationRevision: 1, baseScopeRevision: 0, baseIdentityRevision: ensureMenuPhoto(sql, menuA.id), baseLocationIdentityRevision: locationIdentityBase(sql, menuA.id), idempotencyKey: lostKey });
  assert.ok(lost.status === "UNKNOWN" || lost.status === "CONFIRMED", JSON.stringify(lost));
  const reconciled = await publish("admin", menuA.id, 4, 1, lostKey);
  assert.equal(reconciled.status, "CONFIRMED"); assert.equal(reconciled.menu.publicationRevision, 2);
  assert.equal((await publish("admin", menuA.id, 4, 1, lostKey)).outcome, "IDEMPOTENT_REPLAY");
  assert.deepEqual(await publish("admin", menuA.id, 4, 2, lostKey), { status: "ABORTED", reason: "IDEMPOTENCY_CONFLICT" });
  assert.deepEqual(await publish("a", menuA.id, 4, 1, lostKey), { status: "ABORTED", reason: "IDEMPOTENCY_CONFLICT" }, "chave de outro autor");
  assert.equal(success(await admin.from("nfc_menu_publications").select("id").eq("menu_id", menuA.id)).length, 2);
  console.log(`PASS menus: resposta perdida (${lost.status}) reconciliada pela mesma chave, sem publicacao duplicada; chave reutilizada recusada`);

  // Bloqueios (D2/M7): visivel bloqueado impede; oculto bloqueado publica oculto; outra empresa nao e afetada.
  const blocked = "https://golpe.example.com/pix";
  success(await admin.rpc("nfc_block_destination", { organization_id: orgA, destination_url: blocked,
    idempotency_key: `menu-blk-${Date.now()}`, reason: "Golpe reportado pelo cliente" }));
  const s5 = await save("a", menuA.id, 4, draft([website(1, "https://cafe.example.com/"), website(2, blocked)]));
  assert.deepEqual(await publish("a", menuA.id, s5.menu.draftRevision, 2), { status: "ABORTED", reason: "DESTINATION_BLOCKED" });
  const s6 = await save("a", menuA.id, s5.menu.draftRevision, draft([website(1, "https://cafe.example.com/"), website(2, blocked, false)]));
  const hiddenBlocked = await publish("a", menuA.id, s6.menu.draftRevision, 2);
  assert.equal(hiddenBlocked.status, "CONFIRMED");
  const stored = success(await admin.from("nfc_menu_publication_buttons").select("visible").eq("publication_id", hiddenBlocked.publicationId)
    .eq("destination_url", blocked));
  assert.deepEqual(stored, [{ visible: false }]);
  const sB = await save("b", menuB.id, 1, draft([website(1, blocked)]));
  assert.equal((await publish("b", menuB.id, sB.menu.draftRevision, 0)).status, "CONFIRMED", "bloqueio e da organizacao A");
  console.log("PASS menus: destino visivel bloqueado -> DESTINATION_BLOCKED; oculto bloqueado publicado oculto; empresa B nao afetada");

  // Salvar x publicar simultaneos: a publicacao (se vencer) contem exatamente o rascunho da revisao revisada.
  for (let round = 0; round < 3; round += 1) {
    const base = success(await admin.from("nfc_menus").select("draft_revision, publication_revision").eq("id", menuA.id).single());
    const shape = (rows) => rows.map(b => `${b.position}|${b.button_type}|${b.title}|${b.destination_url}|${b.visible}`).sort();
    const columns = "position, button_type, title, destination_url, visible";
    const reviewed = shape(success(await admin.from("nfc_menu_draft_buttons").select(columns).eq("menu_id", menuA.id)));
    const [saved, racedPublish] = await Promise.all([
      save("a", menuA.id, base.draft_revision, draft([website(1, `https://depois-${round}.example.com/`)])),
      publish("multi", menuA.id, base.draft_revision, base.publication_revision),
    ]);
    assert.equal(saved.status, "CONFIRMED", JSON.stringify(saved));
    assert.ok(racedPublish.status === "CONFIRMED" || racedPublish.reason === "REVISION_CONFLICT", JSON.stringify(racedPublish));
    if (racedPublish.status === "CONFIRMED") {
      const pub = success(await admin.from("nfc_menu_publications").select("draft_revision").eq("id", racedPublish.publicationId).single());
      const published = shape(success(await admin.from("nfc_menu_publication_buttons").select(columns).eq("publication_id", racedPublish.publicationId)));
      assert.equal(pub.draft_revision, base.draft_revision);
      assert.deepEqual(published, reviewed, "publicacao identica ao rascunho revisado, sem o salvamento concorrente");
    }
  }
  console.log("PASS menus: salvar x publicar simultaneos (3 rodadas) sem mistura: publicacao = rascunho da revisao revisada ou PT409");

  // Sem escrita direta pela API (nem ADMIN); leitura isolada por tenant.
  for (const user of ["a", "admin"]) {
    const client = users[user].client;
    denied(await client.from("nfc_menus").insert({ organization_id: orgA, creation_idempotency_key: `direct-${user}`,
      creation_request_hash: "a".repeat(64), created_by: users[user].id, updated_by: users[user].id }));
    denied(await client.from("nfc_menus").update({ display_name: "Invasor" }).eq("id", menuA.id));
    denied(await client.from("nfc_menus").update({ current_publication_id: null, publication_revision: 0 }).eq("id", menuA.id));
    denied(await client.from("nfc_menus").delete().eq("id", menuA.id));
    denied(await client.from("nfc_menu_draft_buttons").insert({ organization_id: orgA, menu_id: menuA.id, position: 9, button_type: "WEBSITE", visible: true }));
    denied(await client.from("nfc_menu_draft_buttons").delete().eq("menu_id", menuA.id));
    denied(await client.from("nfc_menu_publications").update({ display_name: "X" }).eq("menu_id", menuA.id));
    denied(await client.from("nfc_menu_publication_buttons").update({ visible: true }).eq("publication_id", hiddenBlocked.publicationId));
    denied(await client.from("nfc_menu_publication_buttons").insert({ organization_id: orgA, publication_id: hiddenBlocked.publicationId,
      position: 9, button_type: "WEBSITE", title: "X", destination_url: "https://x.example.com/", visible: true }));
  }
  assert.equal(success(await users.a.client.from("nfc_menus").select("id").eq("id", menuA.id)).length, 1);
  for (const table of ["nfc_menus", "nfc_menu_draft_buttons", "nfc_menu_publications", "nfc_menu_publication_buttons"]) {
    assert.deepEqual(success(await users.b.client.from(table).select("organization_id").eq("organization_id", orgA)), [], `B nao le ${table} de A`);
    assert.deepEqual(success(await users.none.client.from(table).select("organization_id")), [], `sem vinculo nao le ${table}`);
    denied(await anonymous.from(table).select("organization_id"));
  }
  assert.deepEqual(await save("b", menuA.id, s6.menu.draftRevision, draft([])), { status: "ABORTED", reason: "FORBIDDEN" });
  assert.deepEqual(await publish("none", menuA.id, s6.menu.draftRevision, 3), { status: "ABORTED", reason: "FORBIDDEN" });
  denied(await anonymous.rpc("nfc_publish_menu", { menu_id: menuA.id, base_draft_revision: 1, base_publication_revision: 0, base_scope_revision: 0, base_identity_revision: 1, base_location_identity_revision: 0, idempotency_key: "anon-1" }));
  console.log("PASS menus: sem INSERT/UPDATE/DELETE/ponteiro pela API (CLIENTE e ADMIN); leitura A/B/sem vinculo/anonimo isolada");
  // Revisao ATUAL: a revogacao posterior deve negar por autorizacao, nao por base desatualizada.
  const latest = success(await admin.from("nfc_menus").select("draft_revision").eq("id", menuA.id).single());
  return { menuA: { id: menuA.id, draftRevision: latest.draft_revision } };
}
