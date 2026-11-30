import { cx } from "./cx";

// Selo de dado SIMULADO (Ecossistema, Etapa 3). Diferente do tracejado "em breve": aqui a interface existe,
// mas os números são de demonstração. Sempre acompanhado de uma frase que diz de onde vêm os números.
export function SimulatedTag({ className }: { className?: string }) {
  return (
    <span className={cx("inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border border-cobalt-100 bg-cobalt-50 px-2.5 font-body text-xs font-semibold text-cobalt-700", className)}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-cobalt-500" />Simulado
    </span>
  );
}
