import assert from "node:assert/strict";
import test from "node:test";
import { googleReviewLabel, isGoogleReviewUrl } from "../src/lib/nfc/google-review.ts";

// 08F.1: somente os DOIS formatos oficiais aprovados pelo usuario em 22/11/2026. Busca generica, perfil, Maps,
// encurtadores, http, parametros extras e variacoes de host/caminho sao recusados (falha fechada).
test("08F.1 link de avaliacao Google: os dois formatos oficiais", () => {
  for (const url of [
    "https://g.page/r/CQ6Nn3-3uKAmEBM/review",
    "https://g.page/r/AbCdEfGhIj_k-LmNoPqRs/review",
    "https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4",
  ]) assert.equal(isGoogleReviewUrl(url), true, url);
  assert.equal(googleReviewLabel, "Avaliar no Google");
});

test("08F.1 link de avaliacao Google: tudo o mais e recusado", () => {
  for (const url of [
    "http://g.page/r/CQ6Nn3-3uKAmEBM/review",
    "https://g.page/r/CQ6Nn3-3uKAmEBM",
    "https://g.page/r/CQ6Nn3-3uKAmEBM/review?x=1",
    "https://g.page/r/CQ6Nn3-3uKAmEBM/review#a",
    "https://g.page/r/curto/review",
    "https://g.page/r/" + "a".repeat(65) + "/review",
    "https://G.page/r/CQ6Nn3-3uKAmEBM/review",
    "https://g.page.evil.example/r/CQ6Nn3-3uKAmEBM/review",
    "https://evil.example/https://g.page/r/CQ6Nn3-3uKAmEBM/review",
    "https://g.page/minhaloja",
    "https://search.google.com/local/writereview?placeid=ChIJ<script>",
    "https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4&hl=pt",
    "https://search.google.com/local/writereview?placeId=ChIJN1t_tDeuEmsRUsoyG83frY4",
    "https://search.google.com/local/writereview?placeid=",
    "https://www.google.com/search?q=cafe+exemplo",
    "https://www.google.com/maps/place/Cafe+Exemplo",
    "https://maps.app.goo.gl/abcdefghij",
    "https://g.co/kgs/abcdefghij",
    " https://g.page/r/CQ6Nn3-3uKAmEBM/review",
    "",
    null,
    42,
  ]) assert.equal(isGoogleReviewUrl(url), false, String(url));
});
