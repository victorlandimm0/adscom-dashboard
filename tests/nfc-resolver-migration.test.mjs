import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("migration do executor: criacao sem senha e sem atribuicao posterior de credencial", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261114000100_nfc_public_resolver.sql", import.meta.url), "utf8")
    .replace(/--[^\r\n]*/g, "").replace(/\s+/g, " ").toLowerCase();
  const creations = sql.match(/create role nfc_resolver_executor\b[^;]*;/g) ?? [];
  assert.deepEqual(creations, ["create role nfc_resolver_executor login noinherit nosuperuser nobypassrls nocreatedb nocreaterole noreplication connection limit 5;"]);
  assert.doesNotMatch(sql, /alter\s+(?:role|user)\s+nfc_resolver_executor\b[^;]*\bpassword\b/);
});
