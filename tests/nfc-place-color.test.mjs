import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { contrast, dominantVividColor, isMenuAccentFor, menuAccentCss, menuAccentFrom, placePalette } from "../src/lib/nfc/place-color.ts";
import { placeColorFromBytes } from "../src/lib/nfc/place-color-server.ts";

// Etapa 4 ("Chegada"): sugestao de cor a partir da foto; trio confirmado e congelado na publicacao.
const image = (background, logo) => sharp({ create: { width: 120, height: 120, channels: 4, background } })
  .composite(logo ? [{ input: { create: { width: 50, height: 50, channels: 4, background: logo } }, top: 35, left: 35 }] : []).webp().toBuffer();
const hue = (hex) => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)); return r >= g && r >= b ? "r" : g >= b ? "g" : "b"; };

test("Etapa 4: sugestao a partir da imagem; branco, preto e cinza nao contam", async () => {
  assert.equal(hue(await placeColorFromBytes(await image("#FFFFFF", "#D2232A"))), "r", "logo vermelho em fundo branco");
  assert.equal(hue(await placeColorFromBytes(await image("#030407", "#178A78"))), "g", "logo verde-agua em fundo preto");
  assert.equal(hue(await placeColorFromBytes(await image("#1558C9"))), "b", "fundo azul");
  assert.equal(await placeColorFromBytes(await image("#FFFFFF", "#808080")), null, "monocromatico: sem sugestao");
  assert.equal(await placeColorFromBytes(await image("#000000", "#FFFFFF")), null);
  assert.equal(await placeColorFromBytes(new Uint8Array([1, 2, 3])), null, "bytes invalidos: null, sem erro");
  const speck = new Uint8Array(100 * 4).fill(255); speck.set([210, 35, 42, 255], 0);
  assert.equal(dominantVividColor(speck), null, "mancha < 3% da area nao define a marca");
});

test("Etapa 4: trio com contraste AA nos dois temas (mesma regra do banco)", () => {
  for (const hex of ["#D2232A", "#FFD400", "#178A78", "#0B1E3F", "#FF5C97", "#E3A25C", "#5C2E0E", "#E8F0FF", "#00FF66", "#1558C9"]) {
    for (const theme of ["LIGHT", "DARK"]) {
      const accent = menuAccentFrom(hex, theme);
      assert.ok(accent && isMenuAccentFor(accent, theme), `${hex} ${theme}`);
      assert.ok(contrast(accent.color, accent.onColor) >= 4.5 && contrast(accent.inkColor, theme === "LIGHT" ? "#F7F7F4" : "#161921") >= 3.5);
      assert.deepEqual(menuAccentFrom(accent.color, theme), accent, `${hex} ${theme}: salvar de novo nao muda a cor (idempotente)`);
    }
  }
  assert.equal(menuAccentFrom("#FFD400", "LIGHT").onColor, "#030407", "amarelo: texto escuro");
  assert.equal(menuAccentFrom("#0B1E3F", "LIGHT").onColor, "#FFFFFF", "azul-marinho: texto claro");
  assert.equal(menuAccentFrom("#d2232a", "LIGHT").color, "#D2232A", "aceita minusculas, grava maiusculas");
  for (const bad of ["red", "#12345", "", null, "#D2232A;}"]) assert.equal(menuAccentFrom(bad, "LIGHT"), null, String(bad));
  assert.equal(placePalette("#1558C9", "light").accent, "#1558C9", "cor dentro dos limites e mantida exatamente");
});

test("Etapa 4: validacao do trio e tokens CSS", () => {
  const ok = { color: "#D2232A", onColor: "#FFFFFF", inkColor: "#D2232A" };
  assert.ok(isMenuAccentFor(ok, "LIGHT"));
  assert.ok(!isMenuAccentFor({ ...ok, onColor: "#F5F5F2" }, "LIGHT") || contrast(ok.color, "#F5F5F2") >= 4.5);
  assert.ok(!isMenuAccentFor({ color: "#E8C517", onColor: "#FFFFFF", inkColor: "#947E0F" }, "LIGHT"), "branco sobre amarelo");
  assert.ok(!isMenuAccentFor({ ...ok, inkColor: "#F7F7F4" }, "LIGHT"), "tinta clara no tema claro");
  assert.ok(!isMenuAccentFor({ ...ok, extra: 1 }, "LIGHT") && !isMenuAccentFor({ color: "#D2232A" }, "LIGHT") && !isMenuAccentFor(null, "LIGHT"));
  assert.equal(menuAccentCss(ok, "LIGHT"), "body.light{--accent:#D2232A;--on-accent:#FFFFFF;--accent-ink:#D2232A;--focus:#D2232A}");
  assert.equal(menuAccentCss({ ...ok, color: "red" }, "LIGHT"), "", "trio invalido: nada (Cobalt)");
});
