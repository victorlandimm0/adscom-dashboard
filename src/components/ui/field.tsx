import type { LabelHTMLAttributes, ReactNode } from "react";
import { cx } from "./cx";

// Classe única de campos (input, select, textarea). Estado inválido via aria-invalid="true".
export const fieldClass = cx(
  "block w-full rounded-field border border-graphite-300 bg-white px-3.5 py-2.5 font-body text-aux text-ink",
  "placeholder:text-graphite-600 transition-[border-color,box-shadow] duration-150",
  "hover:border-graphite-500 focus:border-cobalt-500 focus:outline-none focus:ring-4 focus:ring-cobalt-100",
  "disabled:cursor-not-allowed disabled:bg-graphite-50 disabled:text-graphite-600",
  "aria-[invalid=true]:border-danger-700 aria-[invalid=true]:focus:ring-danger-50",
);

export const labelClass = "block font-body text-aux font-semibold text-ink";

export function Label({ className, ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cx(labelClass, className)} {...props} />;
}

// Texto de ajuda ou de erro ligado ao campo por aria-describedby (o id é obrigatório).
export function FieldHint({ id, error = false, children }: { id: string; error?: boolean; children: ReactNode }) {
  return <p id={id} className={cx("mt-1.5 font-body text-aux", error ? "text-danger-700" : "text-graphite-600")}>{children}</p>;
}
