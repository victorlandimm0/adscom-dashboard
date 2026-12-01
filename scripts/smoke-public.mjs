// Uso: node scripts/smoke-public.mjs https://dominio [--plate CODIGO] [--probe-limits]
// Somente leitura. Saída 0 se tudo passou e 1 se algo falhou. Veja docs/lancamento-v1.md.
import { runSmoke, summarize } from "./smoke-public-lib.mjs";

const args = process.argv.slice(2);
const base = args.find((arg) => /^https?:\/\//.test(arg));
const option = (name) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
if (!base) {
  console.log("Uso: node scripts/smoke-public.mjs https://dominio [--plate CODIGO] [--probe-limits]");
  process.exit(2);
}
console.log(`Verificando ${base}${option("--plate") ? " (com placa real)" : ""}${args.includes("--probe-limits") ? " (com rajada de limite)" : ""}\n`);
const results = await runSmoke(base, { plate: option("--plate"), probeLimits: args.includes("--probe-limits") });
for (const result of results) {
  console.log(`${result.ok ? "PASS" : "FAIL"} ${result.name}`);
  for (const detail of result.details) console.log(`     - ${detail}`);
}
const { total, failed } = summarize(results);
console.log(`\n${total - failed} de ${total} verificações passaram.`);
process.exit(failed === 0 ? 0 : 1);
