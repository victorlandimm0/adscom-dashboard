import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canConfigurePlate, configurationMessages, configurationStatusFor, isConfigurationStatus, parseReview, readBaseRevision, reviewSearch,
} from "../src/lib/nfc/plate-configuration-flow.ts";

const key = "cfg-0b8a3f52-1c2d-4e5f-8a9b-0c1d2e3f4a5b";
const review = { destinationUrl: "https://shop.example.com/a?ref=nfc&x=1", baseRevision: 3, idempotencyKey: key };
const asSearch = (query) => Object.fromEntries(new URLSearchParams(query.slice(1)));

test("permissão de interface espelha a Opção A (o banco continua decidindo)", () => {
  assert.equal(canConfigurePlate({ isAdmin: true, status: "PREPARED" }), true);
  assert.equal(canConfigurePlate({ isAdmin: true, status: "INACTIVE" }), true);
  assert.equal(canConfigurePlate({ isAdmin: false, status: "ACTIVE" }), true);
  for (const status of ["PREPARED", "INACTIVE", "active", ""]) assert.equal(canConfigurePlate({ isAdmin: false, status }), false, status);
});

test("resultado do módulo vira status de interface sem perder conflito/idempotência", () => {
  const confirmed = (outcome) => ({ status: "CONFIRMED", outcome, configurationId: key, revision: 1, destinationUrl: review.destinationUrl });
  assert.equal(configurationStatusFor(confirmed("COMMITTED")), "published");
  assert.equal(configurationStatusFor(confirmed("IDEMPOTENT_REPLAY")), "replayed");
  for (const [reason, status] of [["REVISION_CONFLICT", "revision-conflict"], ["IDEMPOTENCY_CONFLICT", "idempotency-conflict"],
    ["FORBIDDEN", "forbidden"], ["INVALID_REQUEST", "invalid-destination"], ["ISOLATION_UNAVAILABLE", "failed"], ["SOMETHING_NEW", "failed"]]) {
    assert.equal(configurationStatusFor({ status: "ABORTED", reason }), status, reason);
  }
  for (const [status, message] of Object.entries(configurationMessages)) {
    assert.equal(isConfigurationStatus(status), true);
    assert.equal(message.success, status === "published" || status === "replayed", status);
  }
  for (const bad of ["toString", "__proto__", "PUBLISHED", undefined, ["published"]]) assert.equal(isConfigurationStatus(bad), false);
});

test("revisão: ida e volta pela URL e revalidação completa", () => {
  const query = reviewSearch(review);
  assert.deepEqual(parseReview(asSearch(query)), { ...review, unknown: false });
  assert.deepEqual(parseReview(asSearch(reviewSearch(review, true))), { ...review, unknown: true });
  const base = asSearch(query);
  for (const [name, value] of [["step", "edit"], ["destination", "http://shop.example.com/a"], ["destination", "https://Shop.example.com/"],
    ["base", "-1"], ["base", "01"], ["base", "1.5"], ["base", "99999999999999999"], ["key", "cfg-x"], ["key", key.toUpperCase()], ["key", ""]]) {
    assert.equal(parseReview({ ...base, [name]: value }), null, `${name}=${value}`);
  }
  assert.equal(parseReview({ ...base, destination: [review.destinationUrl, review.destinationUrl] }), null);
  assert.equal(parseReview({}), null);
  assert.equal(parseReview({ ...base, result: "other" }).unknown, false);
});

test("base de revisão do formulário: somente inteiro não negativo seguro", () => {
  assert.equal(readBaseRevision("0"), 0);
  assert.equal(readBaseRevision("42"), 42);
  for (const bad of [null, "", "-1", "01", "1e3", " 1", "9007199254740993", new Blob(["1"])]) assert.equal(readBaseRevision(bad), null);
});
