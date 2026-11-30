// Chamado apenas pelo harness local (test-rls-api.mjs). Incremento 08C: concorrencia REAL entre ativacao/reativacao/troca
// para MENU, publicacao e bloqueio de destino, com uma transacao SEGURADA (psql) e a outra pela API (PostgREST).
// Registra o comportamento OBSERVADO (40001 na transacao segurada, codigos e tempos na API, retentativas do PostgREST
// pelos logs do PostgreSQL) e verifica que nenhum desfecho e incoerente: sem ativacao indevida, sem mistura de versoes.
import assert from "node:assert/strict";
import { ensureMenuPhoto, locationIdentityBase } from "./test-identity-fixture.mjs";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { createMenu, newMenuIdempotencyKey, publishMenu, saveMenuDraft } from "../src/lib/nfc/menus.ts";
import { configurePlateMenu, newPlateMenuIdempotencyKey } from "../src/lib/nfc/plate-menu-configuration.ts";
import { activatePlate, newActivationKey } from "../src/lib/nfc/plate-lifecycle.ts";
import { blockDestination, newDestinationBlockKey } from "../src/lib/nfc/plate-blocks.ts";
import { configurePlateDirect, newIdempotencyKey } from "../src/lib/nfc/plate-configuration.ts";

const container = "supabase_db_adscom-dashboard";
const reason = "Golpe reportado no destino";

function heldTransaction(userId, call, seconds = 2) {
  return new Promise((resolve) => {
    const child = spawn("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At"],
      { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let stdout = "", stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(`begin isolation level serializable;
      set local request.jwt.claims = '{"sub":"${userId}","role":"authenticated"}';
      set local role authenticated;
      select ${call};
      select pg_sleep(${seconds});
      commit;`);
  });
}

export async function testNfcMenuResolverConcurrency({ users, orgA, sql, executorUrl }) {
  const admin = users.admin.client;
  const waitForHolder = async () => {
    for (let attempt = 0; attempt < 40; attempt++) {
      if (sql(`select count(*) from pg_stat_activity where pid <> pg_backend_pid() and state = 'active' and query like '%pg_sleep(%';`).trim() === "1") return;
      await delay(100);
    }
    assert.fail("Sessao que segura a transacao nao iniciou");
  };
  const race = async (held, viaApi) => {
    const since = new Date().toISOString(); // somente esta corrida
    const holder = heldTransaction(users.admin2.id, held);
    await waitForHolder();
    const t = Date.now();
    const api = await viaApi();
    const apiMs = Date.now() - t;
    const heldResult = await holder;
    // Retentativas do PostgREST: 40001 registrados pelo PostgreSQL para o papel do PostgREST nesta corrida.
    // O PostgreSQL do contêiner registra no stderr: os dois fluxos sao lidos.
    const output = spawnSync("docker", ["logs", container, "--since", since], { encoding: "utf8" });
    const logs = `${output.stdout}${output.stderr}`;
    const apiSerialization = (logs.match(/authenticator@postgres ERROR:\s+could not serialize/g) ?? []).length;
    const apiRevisionConflicts = (logs.match(/authenticator@postgres ERROR:\s+revision conflict/g) ?? []).length;
    return { held: heldResult, heldSerialization: heldResult.stderr.includes("could not serialize"), api, apiMs, apiSerialization, apiRevisionConflicts };
  };
  // Pool pequeno: o executor tem CONNECTION LIMIT 5 (H6), que tambem vale para este teste.
  const pool = new pg.Pool({ connectionString: executorUrl, max: 3 });
  const resolve = async (code) => (await pool.query("select nfc_private.resolve_plate($1) as decision", [code])).rows[0].decision;
  const newPlate = (status = "PREPARED") => {
    const code = randomBytes(16).toString("base64url");
    const id = sql(`insert into public.nfc_plates(organization_id,public_code,status,created_by)
      values ('${orgA}','${code}','${status}','${users.admin.id}') returning id;`).trim().split("\n")[0];
    return { id, code };
  };
  const publishedMenu = async (name, url) => {
    const menuId = (await createMenu(admin, { organizationId: orgA, idempotencyKey: newMenuIdempotencyKey("create") })).menu.id;
    await saveMenuDraft(admin, { menuId, baseRevision: 1, content: { displayName: name, description: null, theme: "LIGHT",
      buttons: [{ position: 1, type: "WEBSITE", title: "Unico", destinationUrl: url, visible: true }] } });
    assert.equal((await publishMenu(admin, { menuId, baseDraftRevision: 2, basePublicationRevision: 0, baseScopeRevision: 0,
      baseIdentityRevision: ensureMenuPhoto(sql, menuId), baseLocationIdentityRevision: locationIdentityBase(sql, menuId), idempotencyKey: newMenuIdempotencyKey("publish") })).status, "CONFIRMED");
    return menuId;
  };
  const state = (plateId, url) => {
    const [status, lifecycle, mode] = sql(`select p.status||'|'||p.lifecycle_revision||'|'||c.mode from public.nfc_plates p
      join public.nfc_plate_configurations c on c.id=p.current_configuration_id where p.id='${plateId}';`).trim().split("|");
    const transitions = Number(sql(`select count(*) from public.nfc_plate_status_transitions where plate_id='${plateId}';`).trim());
    const blocked = sql(`select count(*) from public.nfc_security_blocks where organization_id='${orgA}' and destination_url='${url}' and released_at is null;`).trim() === "1";
    return { status, lifecycle: Number(lifecycle), mode, transitions, blocked };
  };
  const observed = [];
  try {
  const note = (label, r) => observed.push(`${label}: segurada=${r.held.code === 0 ? "confirmou" : r.heldSerialization ? "40001" : "falhou"}, `
    + `API=${r.api.status}${r.api.reason ? `/${r.api.reason}` : ""} em ${r.apiMs} ms, 40001 do PostgREST nos logs=${r.apiSerialization}`);
  // Desfecho coerente: transicao registrada se e somente se ACTIVE; ACTIVE com o unico destino bloqueado => resolver neutro.
  const coherent = async (label, plate, url) => {
    const s = state(plate.id, url);
    assert.equal(s.transitions, s.status === "ACTIVE" ? 1 : 0, `${label}: estado e historico coerentes`);
    const decision = await resolve(plate.code);
    if (s.status === "ACTIVE" && s.mode === "MENU" && !s.blocked) assert.equal(decision.kind, "MENU", `${label}: ativa e utilizavel`);
    else assert.deepEqual(decision, { kind: "UNAVAILABLE" }, `${label}: nada publico sem botao utilizavel`);
    return s;
  };

  // A. Bloqueio SEGURADO do unico destino x ativacao pela API.
  {
    const url = "https://race-08c.example.com/a";
    const menu = await publishedMenu("Corrida A", url);
    const plate = newPlate();
    assert.equal((await configurePlateMenu(admin, { plateId: plate.id, baseRevision: 0, menuId: menu, idempotencyKey: newPlateMenuIdempotencyKey() })).status, "CONFIRMED");
    const r = await race(`public.nfc_block_destination('${orgA}','${url}','${newDestinationBlockKey()}','${reason}')`,
      () => activatePlate(admin, { plateId: plate.id, expectedStatus: "PREPARED", baseConfigurationRevision: 1, idempotencyKey: newActivationKey() }));
    note("A bloqueio segurado x ativacao", r);
    const s = await coherent("A", plate, url);
    assert.ok(s.status === "ACTIVE" || s.blocked, "A: ao menos uma operacao confirmou");
    if (r.api.status !== "CONFIRMED") assert.ok(["BLOCKED", "STALE_STATE"].includes(r.api.reason), `A: API sem erro interno: ${JSON.stringify(r.api)}`);
  }
  // B. Ativacao SEGURADA x bloqueio pela API.
  {
    const url = "https://race-08c.example.com/b";
    const menu = await publishedMenu("Corrida B", url);
    const plate = newPlate();
    assert.equal((await configurePlateMenu(admin, { plateId: plate.id, baseRevision: 0, menuId: menu, idempotencyKey: newPlateMenuIdempotencyKey() })).status, "CONFIRMED");
    const r = await race(`public.nfc_activate_plate('${plate.id}','PREPARED',1,'${newActivationKey()}')`,
      () => blockDestination(admin, { organizationId: orgA, destinationUrl: url, idempotencyKey: newDestinationBlockKey(), reason }));
    note("B ativacao segurada x bloqueio", r);
    const s = await coherent("B", plate, url);
    assert.ok(s.status === "ACTIVE" || s.blocked, "B: ao menos uma operacao confirmou");
    if (r.api.status !== "CONFIRMED") assert.ok(["STALE_BLOCK", "TRANSACTION_ABORTED"].includes(r.api.reason), `B: API sem erro interno: ${JSON.stringify(r.api)}`);
  }
  // C. Reativacao SEGURADA (INACTIVE em MENU) x bloqueio pela API.
  {
    const url = "https://race-08c.example.com/c";
    const menu = await publishedMenu("Corrida C", url);
    const plate = newPlate("INACTIVE");
    assert.equal((await configurePlateMenu(admin, { plateId: plate.id, baseRevision: 0, menuId: menu, idempotencyKey: newPlateMenuIdempotencyKey() })).status, "CONFIRMED");
    const r = await race(`public.nfc_activate_plate('${plate.id}','INACTIVE',1,'${newActivationKey()}')`,
      () => blockDestination(admin, { organizationId: orgA, destinationUrl: url, idempotencyKey: newDestinationBlockKey(), reason }));
    note("C reativacao segurada x bloqueio", r);
    const s = await coherent("C", plate, url);
    assert.ok(s.status === "ACTIVE" || s.blocked, "C: ao menos uma operacao confirmou");
  }
  // D. Troca para MENU (CLIENTE, placa ACTIVE em DIRECT) SEGURADA x bloqueio pela API.
  {
    const url = "https://race-08c.example.com/d";
    const menu = await publishedMenu("Corrida D", url);
    const plate = newPlate();
    assert.equal((await configurePlateDirect(admin, { plateId: plate.id, baseRevision: 0, idempotencyKey: newIdempotencyKey(), destinationUrl: "https://direto-08c.example.com/" })).status, "CONFIRMED");
    sql(`update public.nfc_plates set status='ACTIVE' where id='${plate.id}';`);
    const r = await race(`public.nfc_configure_plate_menu('${plate.id}',1,'${menu}','${newPlateMenuIdempotencyKey()}')`,
      () => blockDestination(admin, { organizationId: orgA, destinationUrl: url, idempotencyKey: newDestinationBlockKey(), reason }));
    // O CLIENTE nao segura transacoes nesta funcao auxiliar (sub do ADMIN 2): a regra de C3 e a mesma para os dois papeis.
    note("D troca para MENU segurada x bloqueio", r);
    const s = state(plate.id, url);
    const decision = await resolve(plate.code);
    if (s.mode === "MENU") assert.deepEqual(decision, s.blocked ? { kind: "UNAVAILABLE" } : decision, "D: MENU bloqueado => neutro");
    else assert.deepEqual(decision, { kind: "REDIRECT", url: "https://direto-08c.example.com/" }, "D: troca recusada mantem DIRECT intacto");
    assert.ok(s.mode === "MENU" || s.blocked, "D: ao menos uma operacao confirmou");
  }
  // E. Publicacao SEGURADA de nova versao x resolucoes simultaneas: sempre a versao inteira (antiga ou nova).
  {
    const menu = await publishedMenu("Versao 1", "https://race-08c.example.com/v1");
    const plate = newPlate();
    assert.equal((await configurePlateMenu(admin, { plateId: plate.id, baseRevision: 0, menuId: menu, idempotencyKey: newPlateMenuIdempotencyKey() })).status, "CONFIRMED");
    assert.equal((await activatePlate(admin, { plateId: plate.id, expectedStatus: "PREPARED", baseConfigurationRevision: 1, idempotencyKey: newActivationKey() })).status, "CONFIRMED");
    await saveMenuDraft(admin, { menuId: menu, baseRevision: 2, content: { displayName: "Versao 2", description: null, theme: "DARK",
      buttons: [{ position: 1, type: "WEBSITE", title: "Unico", destinationUrl: "https://race-08c.example.com/v2", visible: true }] } });
    const scope = Number(sql(`select scope_revision from public.nfc_menus where id='${menu}';`).trim());
    const holder = heldTransaction(users.admin.id, `public.nfc_publish_menu('${menu}',3,1,${scope},${ensureMenuPhoto(sql, menu)},${locationIdentityBase(sql, menu)},'${newMenuIdempotencyKey("publish")}')`);
    await waitForHolder();
    const during = await Promise.all(Array.from({ length: 6 }, () => resolve(plate.code)));
    const held = await holder;
    assert.equal(held.code, 0, held.stderr);
    const after = await resolve(plate.code);
    const pairs = [...during, after].map(d => `${d.menu.name}|${d.menu.theme}|${d.menu.buttons[0].url}`);
    assert.ok(during.every(d => d.menu.name === "Versao 1"), "durante a publicacao nao confirmada: versao anterior inteira");
    assert.equal(pairs.at(-1), "Versao 2|DARK|https://race-08c.example.com/v2", "apos o commit: nova versao inteira");
    assert.ok(pairs.every(p => p === "Versao 1|LIGHT|https://race-08c.example.com/v1" || p === "Versao 2|DARK|https://race-08c.example.com/v2"), "nunca mistura");
    observed.push("E publicacao segurada x 6 resolucoes: versao anterior inteira durante; nova inteira apos o commit");
  }
  // F. A API precisa PERDER: associacao SEGURADA trava placa e menu e muda o alcance; a publicacao pela API espera a
  // trava do menu e, apos o commit da segurada, recebe 40001 do PostgreSQL. Observa-se o que o PostgREST faz com isso.
  {
    const menu = await publishedMenu("Corrida F", "https://race-08c.example.com/f");
    const plate = newPlate();
    const scope = Number(sql(`select scope_revision from public.nfc_menus where id='${menu}';`).trim());
    const r = await race(`public.nfc_configure_plate_menu('${plate.id}',0,'${menu}','${newPlateMenuIdempotencyKey()}')`,
      () => publishMenu(admin, { menuId: menu, baseDraftRevision: 2, basePublicationRevision: 1, baseScopeRevision: scope,
        baseIdentityRevision: ensureMenuPhoto(sql, menu), baseLocationIdentityRevision: locationIdentityBase(sql, menu), idempotencyKey: newMenuIdempotencyKey("publish") }));
    assert.equal(r.held.code, 0, r.held.stderr);
    assert.deepEqual(r.api, { status: "ABORTED", reason: "REVISION_CONFLICT" }, "F: publicacao com alcance desatualizado recusada");
    assert.ok(r.apiMs >= 1000, `F: a API esperou a trava do menu (${r.apiMs} ms)`);
    assert.equal(Number(sql(`select count(*) from public.nfc_menu_publications where menu_id='${menu}';`).trim()), 1, "F: nenhuma publicacao nova");
    // Comprovacao (nao suposicao): o PostgreSQL entregou 40001 a transacao da API e a repeticao recusou com PT409.
    assert.ok(r.apiSerialization >= 1 && r.apiRevisionConflicts >= 1, `F: 40001 seguido de repeticao com PT409 nos logs (${r.apiSerialization}/${r.apiRevisionConflicts})`);
    observed.push(`F associacao segurada x publicacao: API=${r.api.reason} em ${r.apiMs} ms; logs do PostgREST: 40001=${r.apiSerialization}, `
      + `PT409 apos 40001=${r.apiRevisionConflicts} (${r.apiSerialization >= 1 && r.apiRevisionConflicts >= 1 ? "PostgREST repetiu a transacao e a repeticao recusou com PT409"
        : r.apiSerialization >= 1 ? "40001 entregue sem repeticao" : "sem 40001: conflito resolvido pela trava"})`);
  }
  console.log(`PASS concorrencia 08C (observado): ${observed.join("; ")}`);
  } finally {
    await pool.end();
  }
}
