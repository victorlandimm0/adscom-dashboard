import type { ReactNode } from "react";
import { cx } from "./cx";

// Selos de procedência do dado. Borda tracejada = "não é dado real" (mesma linguagem da pílula "A definir").
export type DataTagKind = "simulated" | "concept" | "contract";

const tags: Record<DataTagKind, { label: string; title: string }> = {
  simulated: { label: "Simulação", title: "Dados fictícios de demonstração. Nada aqui vem do Google." },
  concept: { label: "Conceito", title: "Recurso ainda não implementado; mostrado para validar a experiência." },
  contract: { label: "Sujeito a contrato Google", title: "Depende de acesso aprovado às APIs do Google e da validação dos termos de uso." },
};

export function DataTag({ kind, inverse = false, className }: { kind: DataTagKind; inverse?: boolean; className?: string }) {
  const { label, title } = tags[kind];
  return (
    <span title={title} className={cx("inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border border-dashed px-2.5 font-body text-xs font-semibold whitespace-nowrap",
      inverse ? "border-graphite-500 text-graphite-300" : kind === "contract" ? "border-cobalt-500/40 text-cobalt-700" : "border-graphite-300 text-graphite-700", className)}>
      {kind === "simulated" && <span aria-hidden="true" className={cx("size-1.5 rounded-full", inverse ? "bg-lime" : "bg-graphite-500")} />}
      {label}
    </span>
  );
}

// Faixa persistente no topo da demonstração: diz o que é simulado e o que não está conectado.
export function SimulationBanner({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div role="note" className="flex flex-col gap-3 rounded-card border border-dashed border-graphite-300 bg-graphite-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
      <p className="font-body text-aux text-graphite-700">
        <DataTag kind="simulated" className="mr-2.5 align-middle sm:mr-3" />{children}
      </p>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
