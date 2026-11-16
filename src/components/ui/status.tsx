import type { ReactNode } from "react";
import { cx } from "./cx";

// Selos: somente para ESTADO (nunca decorativos). "live" = no ar (preto com ponto lima).
export type BadgeTone = "neutral" | "info" | "success" | "warning" | "danger" | "live";

const badgeTones: Record<BadgeTone, string> = {
  neutral: "bg-graphite-100 text-graphite-700",
  info: "bg-cobalt-50 text-cobalt-700",
  success: "bg-success-50 text-success-700",
  warning: "bg-warning-50 text-warning-700",
  danger: "bg-danger-50 text-danger-700",
  live: "bg-ink text-paper",
};
const dotTones: Record<BadgeTone, string> = {
  neutral: "bg-graphite-500", info: "bg-cobalt-500", success: "bg-success-700",
  warning: "bg-warning-700", danger: "bg-danger-700", live: "bg-lime",
};

export function Badge({ tone = "neutral", dot = true, children }: { tone?: BadgeTone; dot?: boolean; children: ReactNode }) {
  return (
    <span className={cx("inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 font-body text-xs font-semibold whitespace-nowrap", badgeTones[tone])}>
      {dot && <span aria-hidden="true" className={cx("size-1.5 rounded-full", dotTones[tone])} />}
      {children}
    </span>
  );
}

// Avisos: a cor reforça o significado; o texto e o papel (role) carregam a mensagem.
export type NoticeTone = "info" | "success" | "warning" | "danger";

const noticeTones: Record<NoticeTone, string> = {
  info: "border-cobalt-100 bg-cobalt-50 text-cobalt-700",
  success: "border-success-700/15 bg-success-50 text-success-700",
  warning: "border-warning-700/15 bg-warning-50 text-warning-700",
  danger: "border-danger-200 bg-danger-50 text-danger-700",
};

// Classe para elementos que precisam manter a própria marcação (role/data-testid/texto direto).
export function noticeClass(tone: NoticeTone, className?: string) {
  return cx("rounded-field border px-4 py-3 font-body text-aux", noticeTones[tone], className);
}

// Aviso completo: erros e avisos interrompem (alert); sucesso e informação são status.
export function Notice({ tone = "info", testId, className, children }: { tone?: NoticeTone; testId?: string; className?: string; children: ReactNode }) {
  return (
    <p role={tone === "danger" || tone === "warning" ? "alert" : "status"} data-testid={testId} className={noticeClass(tone, className)}>
      {children}
    </p>
  );
}
