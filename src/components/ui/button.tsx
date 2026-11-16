import Link from "next/link";
import type { ButtonHTMLAttributes, ComponentProps, ReactNode } from "react";
import { cx, focusRing } from "./cx";

export type ButtonVariant = "primary" | "secondary" | "accent" | "ghost" | "danger" | "inverse" | "inverse-outline";
export type ButtonSize = "sm" | "md" | "lg";

const base = "inline-flex items-center justify-center gap-2 rounded-full font-body font-semibold whitespace-nowrap transition-colors duration-150 ease-out-soft disabled:cursor-not-allowed disabled:opacity-50 aria-busy:cursor-wait";
const variants: Record<ButtonVariant, string> = {
  // Ação principal: preto. Uma por área.
  primary: "bg-ink text-paper hover:bg-graphite-900",
  // Ação de apoio: contorno discreto.
  secondary: "border border-graphite-300 bg-white text-ink hover:border-ink",
  // Ação de destaque/orientação: azul.
  accent: "bg-cobalt-500 text-white hover:bg-cobalt-600",
  // Ação terciária: só texto.
  ghost: "text-cobalt-500 hover:text-cobalt-700 hover:underline underline-offset-4",
  danger: "border border-danger-200 bg-white text-danger-700 hover:bg-danger-50",
  // Sobre fundos pretos (painéis de destaque).
  inverse: "bg-paper text-ink hover:bg-white",
  "inverse-outline": "border border-graphite-700 text-paper hover:border-paper",
};
const sizes: Record<ButtonSize, string> = {
  sm: "min-h-10 px-4 text-aux",
  md: "min-h-11 px-5 text-aux",
  lg: "min-h-13 px-7 text-body",
};

export function buttonClass({ variant = "primary", size = "md", className }: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}) {
  return cx(base, focusRing, variants[variant], variant === "ghost" ? "min-h-11 px-1" : sizes[size], className);
}

function Spinner() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4 motion-safe:animate-spin" fill="none">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant; size?: ButtonSize; pending?: boolean; pendingLabel?: ReactNode;
};

// Botão com estado de carregamento acessível (aria-busy + rótulo alternativo).
export function Button({ variant, size, pending = false, pendingLabel, className, children, disabled, type = "button", ...props }: ButtonProps) {
  return (
    <button type={type} disabled={disabled || pending} aria-busy={pending || undefined} className={buttonClass({ variant, size, className })} {...props}>
      {pending && <Spinner />}
      {pending && pendingLabel ? pendingLabel : children}
    </button>
  );
}

type ButtonLinkProps = ComponentProps<typeof Link> & { variant?: ButtonVariant; size?: ButtonSize };

export function ButtonLink({ variant, size, className, prefetch = false, ...props }: ButtonLinkProps) {
  return <Link prefetch={prefetch} className={buttonClass({ variant, size, className })} {...props} />;
}
