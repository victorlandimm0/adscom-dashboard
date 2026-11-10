// Chamado apenas pelo harness local: sem env, credenciais ou destino proprios.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";

const code = () => randomBytes(16).toString("base64url");

export async function testNfcPlates({ users, orgA, orgB, anonymous }) {
  const admin = users.admin.client;
  const success = (result) => {
    assert.equal(result.error?.code ?? null, null, "Operacao autorizada de placa falhou");
    return result.data;
  };
  const denied = (result) => assert.equal(result.error?.code, "42501", "Esperado bloqueio de placa");
  const units = success(await admin.from("locations").select("id, organization_id").in("organization_id", [orgA, orgB]));
  const unitA = units.find(unit => unit.organization_id === orgA).id;
  const unitB = units.find(unit => unit.organization_id === orgB).id;
  assert.deepEqual(success(await admin.from("nfc_plates").select("id").in("organization_id", [orgA, orgB])), []);

  const plates = success(await admin.from("nfc_plates").insert([
    { organization_id: orgA, location_id: unitA, public_code: code() },
    { organization_id: orgA, location_id: null, public_code: code() },
    { organization_id: orgB, location_id: unitB, public_code: code() },
  ]).select("id, organization_id, location_id, public_code, status, created_at, created_by"));
  assert.equal(plates.length, 3);
  assert.ok(plates.every(plate => plate.id && plate.status === "PREPARED" && plate.created_by === users.admin.id
    && Number.isFinite(Date.parse(plate.created_at))));
  const [plateA, , plateB] = plates;

  // Integridade pelo banco, mesmo para ADMIN e por API direta.
  assert.equal((await admin.from("nfc_plates").insert({ organization_id: orgB, public_code: plateA.public_code })).error?.code, "23505");
  assert.equal((await admin.from("nfc_plates").insert({ organization_id: orgB, location_id: unitA, public_code: code() })).error?.code, "23503");
  assert.equal((await admin.from("nfc_plates").insert({ organization_id: randomUUID(), public_code: code() })).error?.code, "23503");
  for (const public_code of ["curto", code() + "A", code().slice(0, 21) + "B", "AAAAAAAAAAAAAAAAAAAA+A"]) {
    assert.equal((await admin.from("nfc_plates").insert({ organization_id: orgA, public_code })).error?.code, "23514");
  }
  denied(await admin.from("nfc_plates").insert({ organization_id: orgA, public_code: code(), status: "ACTIVE" }));
  denied(await admin.from("nfc_plates").insert({ organization_id: orgA, public_code: code(), created_by: users.a.id }));
  denied(await admin.from("nfc_plates").insert({ id: randomUUID(), organization_id: orgA, public_code: code() }));
  denied(await admin.from("nfc_plates").update({ status: "ACTIVE" }).eq("id", plateA.id));
  denied(await admin.from("nfc_plates").update({ public_code: code() }).eq("id", plateA.id));
  denied(await admin.from("nfc_plates").update({ organization_id: orgB }).eq("id", plateA.id));
  denied(await admin.from("nfc_plates").update({ location_id: null }).eq("id", plateA.id));
  denied(await admin.from("nfc_plates").delete().eq("id", plateA.id));

  const ids = (org) => plates.filter(plate => plate.organization_id === org).map(plate => plate.id).sort();
  for (const [profile, own, other, otherPlate] of [["a", orgA, orgB, plateB], ["b", orgB, orgA, plateA]]) {
    const client = users[profile].client;
    const visible = success(await client.from("nfc_plates").select("id").in("organization_id", [orgA, orgB]));
    assert.deepEqual(visible.map(plate => plate.id).sort(), ids(own));
    assert.deepEqual(success(await client.from("nfc_plates").select("id").eq("id", otherPlate.id)), []);
    assert.deepEqual(success(await client.from("nfc_plates").select("id").eq("public_code", otherPlate.public_code)), []);
    denied(await client.from("nfc_plates").insert({ organization_id: own, public_code: code() }));
    denied(await client.from("nfc_plates").insert({ organization_id: other, public_code: code() }));
    denied(await client.from("nfc_plates").update({ location_id: null }).eq("organization_id", own));
    denied(await client.from("nfc_plates").delete().eq("organization_id", own));
  }
  assert.equal(success(await users.multi.client.from("nfc_plates").select("id").in("organization_id", [orgA, orgB])).length, 3);
  assert.deepEqual(success(await users.none.client.from("nfc_plates").select("id")), []);
  denied(await anonymous.from("nfc_plates").select("id"));
  denied(await anonymous.from("nfc_plates").insert({ organization_id: orgA, public_code: code() }));
  const unchanged = success(await admin.from("nfc_plates").select("id, organization_id, location_id, public_code, status")
    .in("id", plates.map(plate => plate.id)).order("created_at").order("id"));
  assert.equal(unchanged.length, 3);
  for (const plate of plates) {
    const current = unchanged.find(item => item.id === plate.id);
    assert.deepEqual(current, { id: plate.id, organization_id: plate.organization_id, location_id: plate.location_id, public_code: plate.public_code, status: "PREPARED" });
  }
  console.log("PASS nfc_plates: admin cadastra PREPARED, codigo unico/canonico, FK composta, imutabilidade, A/B por UUID e codigo, multi/sem vinculo, anonimo");
  return { plateA, plateB };
}
