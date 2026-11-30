// Somente fixtures do harness local (V12, incremento 1): lista de placas paginada no servidor.
// Dados identificáveis ("LISTA V12 <execução>"), limpeza em finally e conferência de que os
// dados preexistentes fora das empresas de teste continuam idênticos.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { configurePlateDirect, newIdempotencyKey } from "../src/lib/nfc/plate-configuration.ts";

export async function testNfcPlateListUi({ users, orgA, orgB, sql, login, choose }) {
  const run = randomUUID().slice(0, 8);
  const organizations = `'${orgA}','${orgB}'`;
  const outside = () => sql(`select
      (select count(*) from public.nfc_plates where organization_id not in (${organizations}))||'|'||
      (select count(*) from public.locations where organization_id not in (${organizations}))||'|'||
      (select count(*) from public.nfc_plate_configurations where organization_id not in (${organizations}))||'|'||
      (select count(*) from public.nfc_menus where organization_id not in (${organizations}));`).trim();
  const before = outside();
  assert.equal(sql(`select count(*) from public.nfc_plates where organization_id in (${organizations});`).trim(), "0", "Empresas de teste começam sem placas");
  const code = (marker) => {
    const value = randomBytes(16).toString("base64url");
    return marker ? value.slice(0, 2) + marker + value.slice(2 + marker.length) : value;
  };
  const codes = { a: [], b: [] };
  try {
    const varanda = sql(`insert into public.locations(organization_id,name) values ('${orgA}','LISTA V12 ${run} Varanda') returning id;`).trim().split("\n")[0];
    const salao = sql(`insert into public.locations(organization_id,name) values ('${orgA}','LISTA V12 ${run} Salão') returning id;`).trim().split("\n")[0];
    // A: 30 placas (20 ativas, 7 preparadas, 3 inativas). Dois códigos com "_" x "Q" na mesma posição testam o escape do curinga.
    const plan = [];
    for (let index = 0; index < 30; index += 1) {
      const status = index < 20 ? "ACTIVE" : index < 27 ? "PREPARED" : "INACTIVE";
      const marker = index === 0 ? "Zz_9" : index === 1 ? "ZzQ9" : null;
      plan.push({ code: code(marker), status, location: index % 3 === 0 ? varanda : index % 3 === 1 ? salao : null });
    }
    const values = plan.map(p => `('${orgA}','${p.code}','${p.status}',${p.location ? `'${p.location}'` : "null"},'${users.admin.id}')`).join(",");
    const idsA = sql(`insert into public.nfc_plates(organization_id,public_code,status,location_id,created_by) values ${values} returning id;`).trim().split("\n").filter(Boolean);
    plan.forEach((p, index) => { p.id = idsA[index]; codes.a.push(p.code); });
    for (let index = 0; index < 2; index += 1) {
      const value = code();
      codes.b.push(value);
      sql(`insert into public.nfc_plates(organization_id,public_code,status,created_by) values ('${orgB}','${value}','ACTIVE','${users.admin.id}');`);
    }
    // Destino publicado pelo caminho real (RPC) em 5 placas ativas de A.
    for (const p of plan.slice(2, 7)) {
      const result = await configurePlateDirect(users.admin.client, { plateId: p.id, baseRevision: 0, idempotencyKey: newIdempotencyKey(), destinationUrl: `https://lista-${run}.example.com/` });
      assert.equal(result.status, "CONFIRMED", JSON.stringify(result));
      p.configured = true;
    }
    const ordered = sql(`select public_code from public.nfc_plates where organization_id='${orgA}' order by created_at,id;`).trim().split("\n");

    const client = await login(users.a);
    await choose(client, orgA);
    const page = async (query = "") => {
      const { response, html } = await client.request(`/app/nfc${query}`);
      assert.equal(response.status, 200, query);
      assert.ok(!/[Bb]loque/.test(html) && !html.includes("Ativar placa"), `Lista do CLIENTE sem bloqueios nem ativação: ${query}`);
      for (const value of codes.b) assert.ok(!html.includes(value), `Isolamento: código de B fora da lista de A (${query})`);
      return html.replaceAll("<!-- -->", "");
    };
    const shown = (html) => codes.a.filter(value => html.includes(value));

    const first = await page();
    assert.deepEqual(shown(first).sort(), ordered.slice(0, 25).sort(), "Página 1 = 25 primeiras na ordem estável");
    assert.ok(first.includes("Mostrando 1–25 de 30 placas"));
    assert.match(first, /Placas<span[^>]*>30</);
    assert.match(first, /Ativas<span[^>]*>20</);
    assert.match(first, /Sem destino<span[^>]*>25</);
    for (const p of plan.filter(item => shown(first).includes(item.code))) assert.ok(first.includes(`href="/app/nfc/${p.id}"`));
    assert.ok(first.includes(`https://lista-${run}.example.com/`), "Destino direto publicado aparece");
    const second = await page("?pagina=2");
    assert.deepEqual(shown(second).sort(), ordered.slice(25).sort());
    assert.ok(second.includes("Mostrando 26–30 de 30 placas"));
    const beyond = await page("?pagina=99");
    assert.ok(beyond.includes("Mostrando 26–30 de 30 placas"), "Página inexistente mostra a última");
    console.log("PASS lista V12: 25 por página, ordem estável, última página para página inexistente, contadores e isolamento");

    const active = await page("?estado=ativas");
    assert.deepEqual(shown(active).sort(), plan.filter(p => p.status === "ACTIVE").map(p => p.code).sort());
    const prepared = await page("?estado=preparadas");
    assert.deepEqual(shown(prepared).sort(), plan.filter(p => p.status === "PREPARED").map(p => p.code).sort());
    const noDestination = await page("?estado=ativas&destino=sem");
    assert.deepEqual(shown(noDestination).sort(), plan.filter(p => p.status === "ACTIVE" && !p.configured).map(p => p.code).sort());
    assert.ok(noDestination.includes("Mostrando 1–15 de 15 placas"));
    console.log("PASS lista V12: filtros de estado e sem destino combináveis");

    const underscore = await page(`?q=${encodeURIComponent("Zz_9")}`);
    assert.deepEqual(shown(underscore), [plan[0].code], "_ não funciona como curinga");
    const byUnit = await page(`?q=${encodeURIComponent(`${run} Varanda`)}`);
    assert.deepEqual(shown(byUnit).sort(), plan.filter(p => p.location === varanda).map(p => p.code).sort().slice(0, 25).sort());
    const combined = await page(`?estado=preparadas&q=${encodeURIComponent(`${run} Salão`)}`);
    assert.deepEqual(shown(combined).sort(), plan.filter(p => p.status === "PREPARED" && p.location === salao).map(p => p.code).sort());
    for (const hostile of ["%_,(", "a,b)", "%", "\\", "' or 1=1 --"]) {
      const html = await page(`?q=${encodeURIComponent(hostile)}`);
      assert.ok(html.includes("Nenhuma placa encontrada"), `Busca hostil sem resultados: ${hostile}`);
    }
    const crossOrg = await page(`?q=${encodeURIComponent(codes.b[0].slice(0, 10))}`);
    assert.ok(crossOrg.includes("Nenhuma placa encontrada"), "Busca não alcança outra empresa");
    console.log("PASS lista V12: busca por código e unidade com escape, filtros combinados e isolamento");

    const feedback = await page("?status=unavailable&estado=ativas");
    assert.ok(feedback.includes("Placa indisponível nesta empresa."), "Feedback preservado com filtros");
    const invalid = await page("?estado=x&destino=y&pagina=-1&q=");
    assert.ok(invalid.includes("Mostrando 1–25 de 30 placas"), "Parâmetros inválidos voltam ao padrão");
    console.log("PASS lista V12: feedback existente preservado e parâmetros inválidos tratados");
  } catch (error) {
    // Diagnóstico seguro: só mensagens de asserção desta suíte (fixtures locais), nunca erros SDK/CLI.
    console.error(error?.code === "ERR_ASSERTION" ? `FAIL lista V12: ${String(error.message).slice(0, 600)}` : `FAIL lista V12: ${error?.name ?? "erro"}`);
    throw error;
  } finally {
    // Limpeza só das fixtures desta suíte; gatilho de imutabilidade desligado só nesta transação local.
    sql(`begin;
      alter table public.nfc_plate_configurations disable trigger nfc_plate_configurations_immutable;
      update public.nfc_plates set current_configuration_id = null, configuration_revision = 0 where organization_id in (${organizations});
      delete from public.nfc_plate_configurations where organization_id in (${organizations});
      alter table public.nfc_plate_configurations enable trigger nfc_plate_configurations_immutable;
      delete from public.nfc_plates where organization_id in (${organizations});
      delete from public.locations where organization_id in (${organizations}) and name like 'LISTA V12 ${run}%';
      commit;`);
    assert.equal(sql(`select count(*) from public.nfc_plates where organization_id in (${organizations});`).trim(), "0");
    assert.equal(sql(`select count(*) from public.locations where name like 'LISTA V12 ${run}%';`).trim(), "0");
    assert.equal(outside(), before, "Dados fora das empresas de teste intactos");
    console.log("Fixtures da lista V12 removidas; dados preexistentes intactos.");
  }
}
