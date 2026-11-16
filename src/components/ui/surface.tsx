import type { HTMLAttributes } from "react";
import { cx } from "./cx";

// Cartão: usar só quando agrupa conteúdo relacionado ou é clicável.
export const cardClass = "rounded-card border border-graphite-200 bg-white shadow-card";
// Painel escuro de destaque (faixas editoriais, chamadas finais).
export const panelClass = "rounded-panel bg-ink text-paper";
// Divisória para separar seções sem criar caixas.
export const dividerClass = "border-t border-graphite-200";

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cx(cardClass, className)} {...props} />;
}
