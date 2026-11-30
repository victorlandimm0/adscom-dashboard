// Chamado apenas pelo harness local (test-rls-api.mjs). Identidade do menu, M1.7: upload REAL ponta a ponta
// (autorizacao previa com JWT do usuario -> processamento sharp -> gravacao pelo gravador -> registro com vinculo
// md5/bytes x eTag/tamanho -> compensacao), com Storage e banco locais. Nenhuma service_role.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { createUploadGate, uploadIdentityImage } from "../src/lib/nfc/identity-upload.ts";
import { createIdentityWriter, getServerIdentityWriter, resetServerIdentityWriterForTests, userUploadDeps } from "../src/lib/nfc/identity-upload-supabase.ts";

const apiUrl = "http://127.0.0.1:54321";
const bucket = "nfc-identity-masters";
function passed(label) { console.log(`PASS ${label}`); }

// PNG cujo cabecalho declara 20000 x 20000 (400 MP) com IDAT de zeros comprimido (~50 KB): "bomba" de descompressao.
function pngBomb(width, height) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 1; ihdr[9] = 0;
  const idat = deflateSync(Buffer.alloc(height * (1 + Math.ceil(width / 8))), { level: 9 });
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]));
}

export async function testNfcIdentityUpload({ users, orgA, orgB, key, sql, userIds, runId }) {
  const writerEmail = `rls-${runId}-uploader@example.test`;
  const writerPassword = `${randomBytes(24).toString("base64url")}aA!9`;
  const writerClient = createClient(apiUrl, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const signUp = await writerClient.auth.signUp({ email: writerEmail, password: writerPassword });
  assert.equal(signUp.error, null, "Criacao do gravador de teste falhou");
  const writerId = signUp.data.user.id;
  userIds.push(writerId);
  sql(`insert into nfc_private.identity_storage_writers(user_id) values ('${writerId}');`);
  const writer = createIdentityWriter(writerClient);
  const objects = () => Number(sql(`select count(*) from storage.objects where bucket_id='${bucket}' and owner_id='${writerId}';`).trim());
  const deps = (user, extra = {}) => ({ gate: createUploadGate({ maxGlobal: 2, maxPerUser: 1 }), writer: async () => writer,
    ...userUploadDeps(users[user].client), ...extra });
  const upload = (user, kind, file, extra, organizationId = orgA) =>
    uploadIdentityImage(deps(user, extra), { userId: users[user].id, organizationId, kind, file });
  const savedEnv = Object.fromEntries(["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "NFC_IDENTITY_WRITER_EMAIL",
    "NFC_IDENTITY_WRITER_PASSWORD"].map((name) => [name, process.env[name]]));

  try {
    // ===== Caminho feliz: foto com EXIF de orientacao; o banco guarda o que o Storage confirma =====
    const photo = new Uint8Array(await sharp({ create: { width: 3000, height: 2000, channels: 3, background: "#1558c9" } })
      .withMetadata({ orientation: 6 }).jpeg({ quality: 90 }).toBuffer());
    const profile = await upload("a", "PROFILE", photo);
    assert.equal(profile.status, "CONFIRMED", JSON.stringify(profile));
    assert.deepEqual([profile.asset.organizationId, profile.asset.format, profile.asset.width, profile.asset.height], [orgA, "webp", 683, 1024]);
    const path = `${orgA}/${profile.asset.id}/master.webp`;
    const [owner, etag, size, created] = sql(`select o.owner_id||'|'||(o.metadata->>'eTag')||'|'||(o.metadata->>'size')||'|'||a.created_by
      from storage.objects o join public.nfc_identity_assets a on a.master_object = o.name where o.name='${path}';`).trim().split("|");
    assert.deepEqual([owner, created], [writerId, users.a.id]);
    const stored = await users.a.client.storage.from(bucket).download(path);
    assert.equal(stored.error, null);
    const storedBytes = Buffer.from(await stored.data.arrayBuffer());
    assert.equal(etag, `"${createHash("md5").update(storedBytes).digest("hex")}"`);
    assert.equal(Number(size), storedBytes.length);
    const storedMeta = await sharp(storedBytes).metadata();
    assert.deepEqual([storedMeta.format, storedMeta.width, storedMeta.height, storedMeta.exif, storedMeta.orientation], ["webp", 683, 1024, undefined, undefined]);
    const cover = await upload("admin", "COVER", new Uint8Array(await sharp({ create: { width: 4000, height: 3000, channels: 3, background: "#030407" } }).png().toBuffer()), {}, orgB);
    assert.deepEqual([cover.status, cover.asset?.width, cover.asset?.height], ["CONFIRMED", 2560, 1920]);
    passed("M1.7 upload: foto 1024 (EXIF aplicado e removido) e capa 2560 em WebP; eTag/tamanho do Storage = conteudo; autoria do usuario");

    // ===== Autorizacao: nada e processado nem gravado sem acesso =====
    const before = objects();
    for (const user of ["b", "none"]) assert.deepEqual(await upload(user, "PROFILE", photo), { status: "ABORTED", reason: "FORBIDDEN" }, user);
    assert.equal(objects(), before);
    passed("M1.7 autorizacao: outra empresa e sem vinculo recusados antes do processamento, sem objeto");

    // ===== Arquivos malformados e maliciosos =====
    const truncated = photo.slice(0, Math.floor(photo.length / 3));
    const bomb = pngBomb(20000, 20000);
    const started = Date.now();
    const results = [];
    for (const file of [truncated, bomb, new Uint8Array(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")),
      new Uint8Array(await sharp({ create: { width: 4097, height: 16, channels: 3, background: "#fff" } }).png().toBuffer())]) {
      results.push((await upload("a", "COVER", file)));
    }
    const bombMs = Date.now() - started;
    assert.deepEqual(results.map((r) => r.status), ["REJECTED", "REJECTED", "REJECTED", "REJECTED"], JSON.stringify(results));
    assert.equal(results[1].reason, "DIMENSIONS_TOO_LARGE");
    assert.equal(results[3].reason, "DIMENSIONS_TOO_LARGE");
    assert.ok(bombMs < 5000, `recusas demoraram ${bombMs} ms`);
    // Dentro do limite: 4096 x 4096 de cor unica (arquivo minusculo, 16,7 MP decodificados) e aceito com memoria limitada.
    const flat = new Uint8Array(await sharp({ create: { width: 4096, height: 4096, channels: 3, background: "#d4ff24" } }).png().toBuffer());
    assert.equal((await upload("a", "COVER", flat)).status, "CONFIRMED");
    assert.equal(objects(), before + 1);
    passed(`M1.7 malformados/maliciosos: truncado, PNG-bomba 400 MP, SVG e 4097 px recusados sem objeto (${bombMs} ms); 4096 px de cor unica aceito`);

    // ===== Compensacao real: registro recusado apos a gravacao =====
    const refused = await upload("b", "PROFILE", photo, { canManage: async () => "YES" });
    assert.deepEqual(refused, { status: "ABORTED", reason: "FORBIDDEN", compensated: true });
    assert.equal(objects(), before + 1);
    // Resposta perdida APOS o registro confirmado: a exclusao compensatoria e recusada pela policy (objeto registrado).
    let lostAsset;
    const lost = await upload("a", "PROFILE", photo, { register: async (organizationId, assetId) => {
      lostAsset = assetId;
      const outcome = await userUploadDeps(users.a.client).register(organizationId, assetId);
      assert.equal(outcome.ok, true);
      throw new Error("resposta perdida");
    } });
    assert.deepEqual(lost, { status: "ABORTED", reason: "UNAVAILABLE", compensated: false });
    assert.equal(sql(`select count(*) from public.nfc_identity_assets a join storage.objects o on o.name = a.master_object
      where a.id='${lostAsset}';`).trim(), "1");
    passed("M1.7 compensacao: registro recusado apaga o objeto; registro confirmado sem resposta preserva ativo e objeto");

    // ===== Concorrencia real de uploads =====
    const gate = createUploadGate({ maxGlobal: 2, maxPerUser: 1 });
    const same = await Promise.all([0, 1, 2].map(() => uploadIdentityImage({ ...deps("a"), gate }, { userId: users.a.id, organizationId: orgA, kind: "PROFILE", file: photo })));
    assert.deepEqual(same.map((r) => r.status).sort(), ["ABORTED", "ABORTED", "CONFIRMED"]);
    assert.ok(same.filter((r) => r.status === "ABORTED").every((r) => r.reason === "BUSY"));
    const users3 = await Promise.all([["a", orgA], ["b", orgB], ["admin", orgA]].map(([user, organizationId]) =>
      uploadIdentityImage({ ...deps(user), gate }, { userId: users[user].id, organizationId, kind: "PROFILE", file: photo })));
    assert.equal(users3.filter((r) => r.status === "CONFIRMED").length, 2);
    assert.equal(users3.filter((r) => r.status === "ABORTED" && r.reason === "BUSY").length, 1);
    passed("M1.7 concorrencia: 1 upload por usuario e no maximo 2 processamentos simultaneos (demais BUSY, sem objeto)");

    // ===== Credencial do gravador por variaveis de servidor (fluxo da Server Action) =====
    Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: apiUrl, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key,
      NFC_IDENTITY_WRITER_EMAIL: writerEmail, NFC_IDENTITY_WRITER_PASSWORD: writerPassword });
    resetServerIdentityWriterForTests();
    assert.equal((await upload("a", "PROFILE", photo, { writer: getServerIdentityWriter })).status, "CONFIRMED");
    const count = objects();
    process.env.NFC_IDENTITY_WRITER_PASSWORD = `${writerPassword}x`;
    resetServerIdentityWriterForTests();
    assert.deepEqual(await upload("a", "PROFILE", photo, { writer: getServerIdentityWriter }), { status: "ABORTED", reason: "UNAVAILABLE" });
    delete process.env.NFC_IDENTITY_WRITER_EMAIL;
    resetServerIdentityWriterForTests();
    assert.deepEqual(await upload("a", "PROFILE", photo, { writer: getServerIdentityWriter }), { status: "ABORTED", reason: "UNAVAILABLE" });
    assert.equal(objects(), count);
    passed("M1.7 gravador do servidor: credencial de ambiente funciona; senha errada ou ausente fecha o upload sem gravar");
  } finally {
    for (const [name, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    resetServerIdentityWriterForTests();
    // Somente os ativos DESTE modulo (objetos do seu gravador): ativos de fixtures de outros modulos seguem para a limpeza final.
    sql(`delete from public.nfc_identity_assets where organization_id in ('${orgA}','${orgB}') and master_object in (select name from storage.objects where bucket_id='${bucket}' and owner_id='${writerId}');`);
    const leftovers = sql(`select name from storage.objects where bucket_id='${bucket}' and owner_id='${writerId}';`).trim().split("\n").filter(Boolean);
    if (leftovers.length) await writerClient.storage.from(bucket).remove(leftovers);
    writerClient.auth.stopAutoRefresh();
    assert.equal(objects(), 0, "Limpeza de objetos do gravador do M1.7 incompleta");
  }
}
