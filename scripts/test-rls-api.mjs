// Teste de integração SOMENTE LOCAL. --preserve-resolver-credentials reutiliza apenas
// NFC_RESOLVER_DATABASE_URL de .env.local; não altera a credencial da homologação.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import pg from "pg";

const apiUrl = "http://127.0.0.1:54321";
const container = "supabase_db_adscom-dashboard";
const runId = randomUUID();
const orgA = randomUUID();
const orgB = randomUUID();
const organizationIds = [orgA, orgB];
const userIds = [];
const clients = [];
let fixturesStarted = false;
let executorPasswordSet = false;
let stage = "preflight";

function sql(statement) {
  // stdin evita colocar SQL/identidades na linha de comando do processo.
  return execFileSync("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At"], {
    input: statement, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
  });
}

function uuidLiteral(value) {
  assert.match(value, /^[0-9a-f-]{36}$/i);
  return `'${value}'`;
}

function success(result) {
  assert.equal(result.error?.code ?? null, null, "Operação autorizada falhou");
  return result.data;
}

function forbidden(result) {
  assert.equal(result.error?.code, "42501", "Esperado bloqueio por grants/RLS");
}

function passed(label) { console.log(`PASS ${label}`); }

try {
  let executorUrl;
  if (process.argv.includes("--preserve-resolver-credentials")) {
    stage = "resolver-existing-config";
    executorUrl = parseEnv(readFileSync(".env.local", "utf8")).NFC_RESOLVER_DATABASE_URL;
    assert.ok(executorUrl, "Conexão local existente do executor obrigatória");
    let url;
    try { url = new URL(executorUrl); } catch { throw new Error("Conexão local inválida"); }
    assert.ok(url.protocol === "postgresql:" && url.hostname === "127.0.0.1" && url.port === "54322"
      && url.pathname === "/postgres" && url.username === "nfc_resolver_executor" && url.password && !url.search,
    "Executor deve usar exclusivamente o banco e o papel locais esperados");
    const probe = new pg.Client({ connectionString: executorUrl, connectionTimeoutMillis: 5000 });
    stage = "resolver-existing-connection";
    try {
      await probe.connect();
      const result = await probe.query("select current_user as actor, current_database() as db");
      assert.ok(result.rows[0].actor === "nfc_resolver_executor" && result.rows[0].db === "postgres", "Executor inesperado");
    } catch { throw new Error("Não foi possível validar a conexão existente do executor local"); }
    finally { await probe.end(); }
  }
  stage = "local-services";
  execFileSync("docker", ["version"], { stdio: "pipe" });
  const context = JSON.parse(execFileSync("docker", ["context", "inspect"], { encoding: "utf8", stdio: "pipe" }));
  assert.match(context[0].Endpoints.docker.Host, /^(npipe|unix):/, "Docker precisa ser local");
  const status = JSON.parse(execFileSync(process.execPath, ["node_modules/supabase/dist/supabase.js", "status", "-o", "json"], { encoding: "utf8", stdio: "pipe" }));
  assert.equal(new URL(status.API_URL).origin, apiUrl);
  // Chave pública local. Nenhuma service_role/secret é usada nas requisições.
  const key = status.PUBLISHABLE_KEY || status.ANON_KEY;
  assert.ok(key, "Chave pública local indisponível");
  const newClient = () => {
    const client = createClient(apiUrl, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    clients.push(client);
    return client;
  };
  const anonymous = newClient();
  // Garante que as migrations existem ANTES de criar usuários.
  sql("select count(*) from public.organizations; select count(*) from public.user_global_roles; select count(*) from public.locations; select count(*) from public.digital_channels; select count(*) from public.nfc_plates; select count(*) from public.nfc_plate_configurations; select count(*) from public.nfc_plate_status_transitions; select count(*) from public.nfc_security_blocks; select count(*) from public.nfc_menus;");
  // Nunca sobrescrever uma credencial ja existente, mesmo se a opcao de preservacao for esquecida.
  stage = "resolver-credential-preservation";
  if (!executorUrl) assert.equal(sql("select rolpassword is not null from pg_authid where rolname='nfc_resolver_executor';").trim(), "f",
    "Credencial existente: utilize --preserve-resolver-credentials");
  fixturesStarted = true;
  stage = "fixtures-and-regression";
  const users = {};
  for (const name of ["a", "b", "multi", "none", "admin", "admin2"]) {
    const client = newClient();
    const email = `rls-${runId}-${name}@example.test`;
    const password = `${randomUUID()}aA!9`;
    const result = await client.auth.signUp({ email, password });
    assert.equal(result.error, null, "Criação de usuário local falhou");
    if (result.data.user) userIds.push(result.data.user.id);
    assert.ok(result.data.session, "Teste exige confirmação de e-mail desativada somente no Auth local");
    users[name] = { id: result.data.user.id, client, email, password };
  }
  const id = (name) => uuidLiteral(users[name].id);
  sql(`begin;
    insert into public.organizations(id,name) values (${uuidLiteral(orgA)},'TESTE API ${runId} A'),(${uuidLiteral(orgB)},'TESTE API ${runId} B');
    insert into public.organization_members(organization_id,user_id) values
      (${uuidLiteral(orgA)},${id("a")}),(${uuidLiteral(orgB)},${id("b")}),
      (${uuidLiteral(orgA)},${id("multi")}),(${uuidLiteral(orgB)},${id("multi")});
    insert into public.user_global_roles(user_id,role) values (${id("admin")},'ADMIN_ADSCOM'),(${id("admin2")},'ADMIN_ADSCOM');
    commit;`);
  // Resolver público: senha TEMPORÁRIA do executor, gerada por execução, somente no Supabase local
  // (nunca versionada); removida no finally (PASSWORD NULL volta a impedir o login).
  if (!executorUrl) {
    const executorPassword = randomBytes(24).toString("base64url");
    sql(`alter role nfc_resolver_executor password '${executorPassword}';`);
    executorPasswordSet = true;
    executorUrl = `postgresql://nfc_resolver_executor:${executorPassword}@127.0.0.1:54322/postgres`;
  }
  if (process.argv.includes("--dashboard")) {
    const { testDashboard } = await import("./test-dashboard-http.mjs");
    await testDashboard({ users, orgA, orgB, key, sql, executorUrl, userIds, runId });
  }
  const a = users.a.client;
  const admin = users.admin.client;
  const tokenBefore = (await a.auth.getSession()).data.session.access_token;
  // Unidades usam as mesmas identidades, JWTs e limpeza exclusivamente locais.
  const { testLocations } = await import("./test-locations-api.mjs");
  await testLocations({ users, orgA, orgB, anonymous });
  const { testNfcPlates } = await import("./test-nfc-plates-api.mjs");
  const { plateA, plateB } = await testNfcPlates({ users, orgA, orgB, anonymous });
  // Configuracao publicada (RPC unica) sobre as mesmas placas, JWTs e limpeza locais.
  const { testNfcPlateConfigurations } = await import("./test-nfc-plate-configurations-api.mjs");
  const { configurePlateDirect } = await import("../src/lib/nfc/plate-configuration.ts");
  const { plateA2 } = await testNfcPlateConfigurations({ users, orgA, orgB, anonymous, sql });
  // Ativação/reativação (RPC única, exclusiva de ADMIN) com placas próprias nas mesmas empresas.
  const { testNfcPlateLifecycle } = await import("./test-nfc-plate-lifecycle-api.mjs");
  await testNfcPlateLifecycle({ users, orgA, orgB, anonymous, sql });
  // Bloqueios de segurança (somente ADMIN), concorrência real e integração com a ativação.
  const { testNfcPlateBlocks } = await import("./test-nfc-plate-blocks-api.mjs");
  await testNfcPlateBlocks({ users, orgA, orgB, anonymous, sql });
  // Bloqueios de destino (incremento 6): contrato F3, F5, concorrência e isolamento.
  const { testNfcDestinationBlocks } = await import("./test-nfc-destination-blocks-api.mjs");
  await testNfcDestinationBlocks({ users, orgA, orgB, anonymous, sql });
  // Menu Digital (08A): rascunho, publicacoes imutaveis, concorrencia, bloqueios e isolamento.
  const { testNfcMenus } = await import("./test-nfc-menus-api.mjs");
  const { saveMenuDraft } = await import("../src/lib/nfc/menus.ts");
  const { menuA } = await testNfcMenus({ users, orgA, orgB, anonymous, sql });
  // Associacao placa x menu (08B): MENU administrativo, alcance, concorrencia e isolamento.
  const { testNfcPlateMenu } = await import("./test-nfc-plate-menu-api.mjs");
  const { menuPlate } = await testNfcPlateMenu({ users, orgA, orgB, anonymous, sql });
  // Resolver/pagina do menu (08C): concorrencia real entre ativacao, troca de modo, publicacao e bloqueio.
  const { testNfcMenuResolverConcurrency } = await import("./test-nfc-menu-resolver-api.mjs");
  await testNfcMenuResolverConcurrency({ users, orgA, sql, executorUrl });
  // Editor do Menu Digital (08D.1): leituras com JWT real e equivalencia com a regra de publicacao.
  const { testNfcMenuEditorReads } = await import("./test-nfc-menu-editor-api.mjs");
  await testNfcMenuEditorReads({ users, orgA, anonymous, sql });
  // Identidade por unidade (M2.2): snapshot so das substituicoes efetivas, agregado confirmado, isolamento pela API.
  const { testNfcLocationIdentityApi } = await import("./test-nfc-location-identity-api.mjs");
  await testNfcLocationIdentityApi({ users, orgA, anonymous, sql });
  // M3.0: identidade leitora (API real do Storage) e resolvedor com identidade publicada (conexao real do executor).
  const { testNfcIdentityReader } = await import("./test-nfc-identity-reader-api.mjs");
  await testNfcIdentityReader({ users, orgA, orgB, key, sql, userIds, runId, executorUrl });
  // Identidade do menu (M1.6): gravador tecnico restrito, registro com prova pelo Storage, concorrencia e orfaos.
  const { testNfcIdentityWriter } = await import("./test-nfc-identity-writer-api.mjs");
  await testNfcIdentityWriter({ users, orgA, orgB, key, sql, userIds, runId });
  // Upload de identidade (M1.7): processamento real, gravador, registro com vinculo ao conteudo e compensacao.
  const { testNfcIdentityUpload } = await import("./test-nfc-identity-upload-api.mjs");
  await testNfcIdentityUpload({ users, orgA, orgB, key, sql, userIds, runId });
  const { configurePlateMenu } = await import("../src/lib/nfc/plate-menu-configuration.ts");
  const reassociate = (user) => configurePlateMenu(users[user].client, { plateId: menuPlate.plateId, baseRevision: menuPlate.revision,
    menuId: menuPlate.menuId, idempotencyKey: `plate-menu-revoked-${user}-${runId}` });
  const resaveMenu = (user) => saveMenuDraft(users[user].client, { menuId: menuA.id, baseRevision: menuA.draftRevision,
    content: { displayName: null, description: null, theme: "LIGHT", buttons: [] } });
  // Resolver público: conexão real como executor, privilégios mínimos e limites (H2/H6).
  const { testNfcPublicResolverDb } = await import("./test-nfc-public-resolver-db.mjs");
  await testNfcPublicResolverDb({ executorUrl, anonymous });
  const reconfigure = (user) => configurePlateDirect(users[user].client,
    { plateId: plateA2.id, baseRevision: 1, idempotencyKey: `cfg-revoked-${user}-${runId}`, destinationUrl: "https://revoked.example.com/" });
  // Exercita as mesmas leituras de papel, vínculo e empresa usadas por /app.
  for (const [name, expected] of [["a", [orgA]], ["b", [orgB]], ["multi", [orgA, orgB]], ["none", []], ["admin", [orgA, orgB]]]) {
    const { client, id: userId } = users[name];
    const roles = success(await client.from("user_global_roles").select("role").eq("user_id", userId).eq("role", "ADMIN_ADSCOM"));
    const memberships = success(await client.from("organization_members").select("organization_id").eq("user_id", userId));
    const isAdmin = roles.length > 0;
    assert.equal(isAdmin, name === "admin");
    if (isAdmin) assert.deepEqual(memberships, []);
    let companies = [];
    if (isAdmin || memberships.length > 0) {
      let query = client.from("organizations").select("id, name").order("name").order("id");
      // Admin global pode ver empresas preexistentes. Busque suas fixtures por ID,
      // sem depender do limite de pagina ou da quantidade total de empresas.
      if (isAdmin) query = query.in("id", [orgA, orgB]);
      else query = query.in("id", memberships.map(member => member.organization_id));
      companies = success(await query);
    }
    assert.deepEqual(companies.map(company => company.id).sort(), [...expected].sort());
    assert.ok(companies.every(company => company.name.startsWith(`TESTE API ${runId}`)));
    if (!isAdmin) {
      // Consulta sem filtro: um vazamento para B ou dados preexistentes deve falhar,
      // inclusive para o usuario sem vinculo, que nao consulta no fluxo acima.
      const directlyVisible = success(await client.from("organizations").select("id"));
      assert.deepEqual(directlyVisible.map(company => company.id).sort(), [...expected].sort());
    }
  }
  passed("Etapa 05: descoberta de empresas para A, B, múltiplos, sem vínculo e admin sem membership");
  assert.deepEqual(success(await users.b.client.from("organizations").select("id, name").eq("id", orgA)), []);
  assert.deepEqual(success(await users.none.client.from("organizations").select("id, name").eq("id", orgA)), []);
  passed("Etapa 05: UUID direto de A negado para B e usuário sem vínculo");
  assert.deepEqual(success(await a.from("organizations").select("id")).map(r => r.id), [orgA]); passed("A: cliente A vê somente A");
  assert.deepEqual(success(await a.from("organizations").select("id").eq("id", orgB)), []); passed("B: UUID de B invisível");
  forbidden(await a.from("organizations").insert({ name: `TESTE API ${runId} negado` })); passed("C: cliente não cria empresa");
  forbidden(await a.from("organization_members").insert({ organization_id: orgB, user_id: users.a.id })); passed("D: cliente não cria vínculo");
  forbidden(await a.from("user_global_roles").insert({ user_id: users.a.id, role: "ADMIN_ADSCOM" })); passed("E: autoelevação negada");
  const visible = success(await admin.from("organizations").select("id").in("id", [orgA, orgB]));
  assert.equal(visible.length, 2); passed("F: administrador vê A e B");
  const created = success(await admin.from("organizations").insert({ name: `TESTE API ${runId} C` }).select("id").single());
  organizationIds.push(created.id); passed("G: administrador cria empresa");
  forbidden(await anonymous.from("organizations").select("id")); passed("H: anônimo sem acesso");
  const { testDigitalChannels } = await import("./test-digital-channels-api.mjs");
  const { channelA, channelB } = await testDigitalChannels({ users, orgA, orgB, anonymous, organizationIds, runId });
  success(await admin.from("organization_members").delete().eq("organization_id", orgA).eq("user_id", users.a.id));
  assert.deepEqual(success(await a.from("organizations").select("id")), []);
  assert.deepEqual(success(await a.from("locations").select("id").eq("organization_id", orgA)), []);
  assert.deepEqual(success(await a.from("digital_channels").select("*").eq("organization_id", orgA)), []);
  assert.deepEqual(success(await a.from("digital_channels").select("*").eq("id", channelA)), []);
  assert.deepEqual(success(await a.from("nfc_plates").select("id").eq("id", plateA.id)), []);
  assert.deepEqual(await reconfigure("a"), { status: "ABORTED", reason: "FORBIDDEN" });
  assert.deepEqual(success(await a.from("nfc_plate_configurations").select("id").eq("organization_id", orgA)), []);
  assert.deepEqual(await resaveMenu("a"), { status: "ABORTED", reason: "FORBIDDEN" });
  assert.deepEqual(success(await a.from("nfc_menus").select("id").eq("organization_id", orgA)), []);
  assert.equal((await a.auth.getSession()).data.session.access_token, tokenBefore); passed("I: revogação efetiva com o mesmo JWT");
  passed("canais N: membership revogado retira acesso inclusive por UUID, com o mesmo JWT");
  assert.equal(success(await users.b.client.from("digital_channels").select("id").eq("id", channelB)).length, 1);
  assert.equal(success(await users.b.client.from("nfc_plates").select("id").eq("id", plateB.id)).length, 1);

  assert.deepEqual(success(await users.b.client.from("organizations").select("id")).map(r => r.id), [orgB]);
  assert.equal(success(await users.multi.client.from("organizations").select("id")).length, 2);
  assert.deepEqual(success(await users.none.client.from("organizations").select("id")), []);
  passed("B isolado, múltiplos vínculos e usuário sem vínculo");
  assert.equal(success(await admin.from("user_global_roles").select("user_id")).length, 1);
  forbidden(await admin.from("user_global_roles").insert({ user_id: users.none.id, role: "ADMIN_ADSCOM" }));
  forbidden(await admin.from("user_global_roles").delete().eq("user_id", users.admin.id));
  forbidden(await admin.from("organizations").delete().eq("id", orgA));
  assert.deepEqual(success(await users.b.client.from("organizations").update({ name: "TESTE INDEVIDO" }).eq("id", orgB).select("id")), []);
  assert.deepEqual(success(await users.b.client.from("organization_members").update({ organization_id: orgA }).eq("user_id", users.b.id).select("user_id")), []);
  passed("Escritas proibidas e leitura restrita de papéis");
  const adminTokenBefore = (await admin.auth.getSession()).data.session.access_token;
  sql(`delete from public.user_global_roles where user_id=${id("admin")};`);
  assert.deepEqual(success(await admin.from("organizations").select("id")), []);
  assert.deepEqual(success(await admin.from("locations").select("id").in("organization_id", [orgA, orgB])), []);
  forbidden(await admin.from("locations").insert({ organization_id: orgA, name: "TESTE revogado" }));
  assert.deepEqual(success(await admin.from("locations").update({ name: "TESTE revogado" }).eq("organization_id", orgA).select("id")), []);
  assert.deepEqual(success(await admin.from("digital_channels").select("id")), []);
  forbidden(await admin.from("digital_channels").insert({ organization_id: orgA, type: "SITE", url: "https://example.test" }));
  assert.deepEqual(success(await admin.from("digital_channels").update({ location_id: null, url: "https://example.test/revoked" }).eq("id", channelA).select("id")), []);
  assert.deepEqual(success(await admin.from("nfc_plates").select("id").in("organization_id", [orgA, orgB])), []);
  forbidden(await admin.from("nfc_plates").insert({ organization_id: orgA, public_code: "AAAAAAAAAAAAAAAAAAAAAA" }));
  assert.deepEqual(await reconfigure("admin"), { status: "ABORTED", reason: "FORBIDDEN" });
  assert.deepEqual(success(await admin.from("nfc_plate_configurations").select("id").in("organization_id", [orgA, orgB])), []);
  assert.deepEqual(await resaveMenu("admin"), { status: "ABORTED", reason: "FORBIDDEN" });
  assert.deepEqual(await reassociate("admin"), { status: "ABORTED", reason: "FORBIDDEN" });
  assert.deepEqual(success(await admin.from("nfc_menus").select("id").in("organization_id", [orgA, orgB])), []);
  assert.equal((await admin.auth.getSession()).data.session.access_token, adminTokenBefore);
  passed("Revogação de administrador sem renovar sessão");
} catch (error) {
  // Não imprimir erros SDK/CLI completos: podem conter chaves ou sessões.
  console.error(`FAIL stage=${stage}; fixturesStarted=${fixturesStarted}`);
  // Somente nomes de scripts locais e linha/coluna; nunca mensagem, expected/actual ou stack bruta.
  const frames = String(error?.stack ?? "").match(/test-[a-z0-9-]+\.mjs:\d+:\d+/g) ?? [];
  console.error(`FAIL locations=${[...new Set(frames)].join(",") || "unavailable"}; assertion=${error instanceof assert.AssertionError}`);
  console.error("FAIL: teste local não concluído. Verifique Docker local, npm run db:start, migrations e Auth local. Cenários sem PASS continuam pendentes.");
  process.exitCode = 1;
} finally {
  for (const client of clients) client.auth.stopAutoRefresh();
  if (executorPasswordSet) {
    try { sql("alter role nfc_resolver_executor password null;"); } catch { process.exitCode = 1; console.error("Limpeza pendente: senha temporária do executor no Supabase LOCAL."); }
  }
  if (fixturesStarted) {
    try {
      // Limpeza somente de UUIDs desta execução, no contêiner local fixo.
      const organizations = organizationIds.map(uuidLiteral).join(",");
      const users = userIds.map(uuidLiteral).join(",");
      // Revisoes sao imutaveis por trigger. Somente nesta transacao local de limpeza, o
      // proprietario desliga ESSE trigger, zera o ponteiro e remove as revisoes por UUID.
      sql(`begin;
        alter table public.nfc_security_blocks disable trigger nfc_security_blocks_guard;
        delete from public.nfc_security_blocks where organization_id in (${organizations});
        alter table public.nfc_security_blocks enable trigger nfc_security_blocks_guard;
        alter table public.nfc_plate_status_transitions disable trigger nfc_plate_status_transitions_immutable;
        delete from public.nfc_plate_status_transitions where organization_id in (${organizations});
        alter table public.nfc_plate_status_transitions enable trigger nfc_plate_status_transitions_immutable;
        alter table public.nfc_plate_configurations disable trigger nfc_plate_configurations_immutable;
        update public.nfc_plates set current_configuration_id = null, configuration_revision = 0 where organization_id in (${organizations});
        delete from public.nfc_plate_configurations where organization_id in (${organizations});
        alter table public.nfc_plate_configurations enable trigger nfc_plate_configurations_immutable;
        alter table public.nfc_menus disable trigger nfc_menus_guard;
        alter table public.nfc_menu_publications disable trigger nfc_menu_publications_immutable;
        alter table public.nfc_menu_publication_buttons disable trigger nfc_menu_publication_buttons_immutable;
        update public.nfc_menus set current_publication_id = null, publication_revision = 0 where organization_id in (${organizations});
        alter table public.nfc_menu_publication_location_identities disable trigger nfc_menu_publication_location_identities_immutable;
        delete from public.nfc_menu_publication_location_identities where organization_id in (${organizations});
        alter table public.nfc_menu_publication_location_identities enable trigger nfc_menu_publication_location_identities_immutable;
        alter table public.nfc_menu_location_identities disable trigger nfc_menu_location_identities_guard;
        delete from public.nfc_menu_location_identities where organization_id in (${organizations});
        alter table public.nfc_menu_location_identities enable trigger nfc_menu_location_identities_guard;
        delete from public.nfc_menu_publication_buttons where organization_id in (${organizations});
        delete from public.nfc_menu_publications where organization_id in (${organizations});
        delete from public.nfc_menu_draft_buttons where organization_id in (${organizations});
        delete from public.nfc_menus where organization_id in (${organizations});
        delete from public.nfc_identity_assets where organization_id in (${organizations});
        alter table public.nfc_menu_publication_buttons enable trigger nfc_menu_publication_buttons_immutable;
        alter table public.nfc_menu_publications enable trigger nfc_menu_publications_immutable;
        alter table public.nfc_menus enable trigger nfc_menus_guard;
        delete from public.nfc_plates where organization_id in (${organizations});
        delete from public.digital_channels where organization_id in (${organizations});
        delete from public.locations where organization_id in (${organizations});
        delete from public.organization_members where organization_id in (${organizations});
        delete from public.organizations where id in (${organizations}) or name in ('TESTE API ${runId} C','TESTE API ${runId} negado');
        ${users ? `delete from auth.users where id in (${users});` : ""}
        commit;`);
      assert.equal(sql(`select
        (select count(*) from public.nfc_menus where organization_id in (${organizations})) +
        (select count(*) from public.nfc_menu_publication_location_identities where organization_id in (${organizations})) +
        (select count(*) from public.nfc_menu_location_identities where organization_id in (${organizations})) +
        (select count(*) from public.nfc_identity_assets where organization_id in (${organizations})) +
        (select count(*) from public.nfc_menu_draft_buttons where organization_id in (${organizations})) +
        (select count(*) from public.nfc_menu_publications where organization_id in (${organizations})) +
        (select count(*) from public.nfc_menu_publication_buttons where organization_id in (${organizations})) +
        (select count(*) from public.nfc_security_blocks where organization_id in (${organizations})) +
        (select count(*) from public.nfc_plate_status_transitions where organization_id in (${organizations})) +
        (select count(*) from public.nfc_plate_configurations where organization_id in (${organizations})) +
        (select count(*) from public.nfc_plates where organization_id in (${organizations})) +
        (select count(*) from public.digital_channels where organization_id in (${organizations})) +
        (select count(*) from public.locations where organization_id in (${organizations})) +
        (select count(*) from public.organization_members where organization_id in (${organizations})) +
        (select count(*) from public.organizations where id in (${organizations})) +
        ${users ? `(select count(*) from auth.users where id in (${users}))` : "0"};`).trim(), "0", "Limpeza de fixtures incompleta");
      console.log("Fixtures locais desta execução removidas.");
    } catch {
      console.error(`Limpeza pendente: fixtures TESTE API ${runId}; usuários rls-${runId}-*@example.test no ambiente LOCAL. Não execute este teste no remoto.`);
      process.exitCode = 1;
    }
  }
}
