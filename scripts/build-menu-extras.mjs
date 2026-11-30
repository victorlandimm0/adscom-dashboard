// 08F.4: gera o UNICO script da pagina publica do menu (barra P3 e paineis), servido pela propria origem.
// Junta a biblioteca qrcode-generator (MIT, aviso de licenca preservado) e o script proprio num escopo fechado,
// nomeia o arquivo pelo conteudo (12 hex do sha256 => cache imutavel) e grava o manifesto com a integridade (SRI sha384).
// Uso: node scripts/build-menu-extras.mjs  (rodar sempre que o script proprio ou a biblioteca mudarem).
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const libraryVersion = "2.0.4";
const lf = (text) => text.replace(/\r\n?/g, "\n");

export async function buildMenuExtras() {
  const pkg = JSON.parse(readFileSync(new URL("node_modules/qrcode-generator/package.json", root), "utf8"));
  if (pkg.version !== libraryVersion) throw new Error(`qrcode-generator ${pkg.version} != ${libraryVersion} aprovada`);
  let library = lf(readFileSync(new URL("node_modules/qrcode-generator/dist/qrcode.js", root), "utf8"));
  // Remove o carregador UMD do fim (AMD/CommonJS): no navegador, dentro do escopo fechado, ele nao tem uso.
  const umd = library.lastIndexOf("\n(function (factory) {");
  if (umd < 0) throw new Error("estrutura inesperada da biblioteca");
  library = library.slice(0, umd).trimEnd();
  const own = lf(readFileSync(new URL("src/lib/nfc/public-extras/menu-extras.client.js", root), "utf8")).trim();
  const code = "/* ADSCOM - Menu Digital: barra P3 e paineis (08F.4). Gerado por scripts/build-menu-extras.mjs; nao editar.\n"
    + ` * Inclui qrcode-generator ${libraryVersion} (MIT), aviso de licenca abaixo. */\n`
    + "(function () {\n" + library + "\n\n" + own + "\n})();\n";
  const hash = createHash("sha256").update(code, "utf8").digest("hex").slice(0, 12);
  return {
    code,
    file: `/menu/extras.${hash}.js`,
    integrity: `sha384-${createHash("sha384").update(code, "utf8").digest("base64")}`,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { code, file, integrity } = await buildMenuExtras();
  const dir = new URL("public/menu/", root);
  mkdirSync(dir, { recursive: true });
  for (const old of readdirSync(dir)) if (/^extras\.[0-9a-f]{12}\.js$/.test(old)) rmSync(new URL(old, dir));
  writeFileSync(new URL(`public${file}`, root), code, "utf8");
  writeFileSync(new URL("src/lib/nfc/public-extras/manifest.ts", root),
    "// Gerado por scripts/build-menu-extras.mjs; nao editar.\n"
    + `export const menuExtrasScript = { file: "${file}", integrity: "${integrity}" } as const;\n`, "utf8");
  console.log(`${file} (${Buffer.byteLength(code)} bytes) ${integrity}`);
}
