import Link from "next/link";
import type { ReactNode } from "react";
import { cx, focusRing } from "./cx";
import { Icon, type IconName } from "./icons";

// Cabeçalho de página. O <h1 id="page-title"> recebe só texto (os testes HTTP comparam ">Título</h1>").
// titleClassName substitui o estilo padrão do título (ex.: códigos em fonte mono, que precisam ser lidos com exatidão).
export function PageHeader({ eyebrow, title, titleClassName, description, actions, back, children }: {
  eyebrow?: ReactNode; title: string; titleClassName?: string; description?: ReactNode; actions?: ReactNode;
  back?: { href: string; label: string }; children?: ReactNode;
}) {
  return (
    <header className="mb-10">
      {back && (
        <Link href={back.href} prefetch={false}
          className={cx(focusRing, "group mb-4 inline-flex min-h-11 items-center gap-1.5 rounded-md font-body text-aux font-semibold text-graphite-600 hover:text-ink")}>
          <Icon name="arrowLeft" className="size-4 transition-transform duration-150 group-hover:-translate-x-0.5" />{back.label}
        </Link>
      )}
      <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          {eyebrow && <p className="mb-3 font-code text-code font-medium tracking-[0.14em] text-cobalt-500 uppercase">{eyebrow}</p>}
          <h1 id="page-title" className={titleClassName ?? "font-display text-[2rem] leading-[1.08] font-bold tracking-[-0.035em] break-words text-ink sm:text-h1"}>{title}</h1>
          {description && <div className="mt-3 max-w-2xl font-body text-body text-graphite-600">{description}</div>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-3">{actions}</div>}
      </div>
      {children}
    </header>
  );
}

// Abas por link (navegação entre seções). Ativa: fundo preto; demais: texto discreto.
// V12: alvo de 44 px e contador opcional (número real; ausente quando não lido).
// fill (Ecossistema, Etapa 2): no celular, as abas dividem a largura toda (4 abas cabem em 320 px sem rolar).
// scrollable (unificação, 30/11/2026): com muitas abas (NFC tem seis), a lista rola na horizontal em telas
// estreitas em vez de espremer os rótulos; tem precedência sobre fill.
export function Tabs({ label, items, fill = false, scrollable = false }: {
  label: string; items: { href: string; label: string; active: boolean; count?: number | null }[]; fill?: boolean; scrollable?: boolean;
}) {
  const spread = fill && !scrollable;
  return (
    <nav aria-label={label} className={scrollable ? "-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0" : undefined}>
      <ul className={cx("gap-1 rounded-full border border-graphite-200 bg-white p-1", spread ? "flex w-full sm:inline-flex sm:w-auto" : "inline-flex", scrollable && "w-max")}>
        {items.map(item => (
          <li key={item.href} className={spread ? "min-w-0 flex-1 sm:flex-none" : undefined}>
            <Link href={item.href} prefetch={false} aria-current={item.active ? "page" : undefined}
              className={cx(focusRing, "inline-flex min-h-11 items-center gap-2 rounded-full font-body text-aux font-semibold transition-[color,background-color,transform] duration-150 active:scale-[0.97]",
                scrollable && "whitespace-nowrap",
                spread ? "w-full justify-center px-2 sm:w-auto sm:px-4" : "px-4",
                item.active ? "bg-ink text-paper" : "text-graphite-600 hover:bg-graphite-100 hover:text-ink")}>
              {item.label}
              {typeof item.count === "number" && (
                <span className={cx("text-xs font-semibold tabular-nums", item.active ? "text-graphite-300" : "text-graphite-600")}>{item.count}</span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

// Estado vazio: explica a ausência de dados e o próximo passo. Nunca mostra números estimados.
export function EmptyState({ icon, title, children, action, testId }: {
  icon: IconName; title: string; children?: ReactNode; action?: ReactNode; testId?: string;
}) {
  return (
    <div data-testid={testId} className="flex flex-col items-start gap-4 border-t border-graphite-200 py-12 sm:flex-row sm:gap-6">
      <span className="flex size-12 shrink-0 items-center justify-center rounded-card bg-ink text-paper"><Icon name={icon} className="size-5" /></span>
      <div className="max-w-xl">
        <p className="font-display text-h3 font-semibold text-ink">{title}</p>
        {children && <div className="mt-2 font-body text-body text-graphite-600">{children}</div>}
        {action && <div className="mt-5">{action}</div>}
      </div>
    </div>
  );
}
