import Link from "next/link";
import type { ReactNode } from "react";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icons";
import { DataTag, type DataTagKind } from "@/components/ui/simulation";
import { periodLabels, type PeriodKey, type Recommendation } from "@/lib/reviews/insights";

export function pathWithQuery(path: string, query: Record<string, string> = {}) {
  const search = new URLSearchParams(query).toString();
  return `${path}${search ? `?${search}` : ""}`;
}

// Cabeçalho de bloco: título, para que serve e de onde vem o dado.
export function SectionHeading({ id, title, description, tags = [], aside }: {
  id: string; title: string; description?: ReactNode; tags?: DataTagKind[]; aside?: ReactNode;
}) {
  return (
    <div className="mb-6 flex scroll-mt-28 flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 id={id} className="font-display text-h3 font-semibold text-balance text-ink">{title}</h2>
          {tags.map(tag => <DataTag key={tag} kind={tag} />)}
        </div>
        {description && <p className="mt-1.5 max-w-[62ch] font-body text-aux text-graphite-600">{description}</p>}
      </div>
      {aside && <div className="shrink-0">{aside}</div>}
    </div>
  );
}

// Período por link: compartilhável e válido também sem JavaScript; escopo = tudo o que está abaixo.
export function PeriodControl({ path, period }: { path: string; period: PeriodKey }) {
  return (
    <nav aria-label="Período">
      {/* Pasta visual: no celular os quatro períodos dividem a largura (sem rolagem nem estouro em 320 px). */}
      <ul className="flex w-full gap-1 rounded-full border border-graphite-200 bg-white p-1 sm:inline-flex sm:w-max">
        {(Object.entries(periodLabels) as [PeriodKey, string][]).map(([key, label]) => (
          <li key={key} className="min-w-0 flex-1 sm:flex-none">
            <Link href={pathWithQuery(path, key === "30d" ? {} : { periodo: key })} prefetch={false} scroll={false} aria-current={key === period ? "true" : undefined}
              className={cx(focusRing, "inline-flex min-h-9 w-full items-center justify-center rounded-full px-2 font-body text-xs font-semibold whitespace-nowrap transition-[color,background-color,transform] duration-150 active:scale-[0.97] sm:px-3.5",
                key === period ? "bg-ink text-paper" : "text-graphite-600 hover:text-ink")}>
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

const priorityText: Record<Recommendation["priority"], { label: string; dot: string }> = {
  1: { label: "Agora", dot: "bg-danger-700" },
  2: { label: "Esta semana", dot: "bg-warning-700" },
  3: { label: "Quando puder", dot: "bg-graphite-500" },
};

// Lista de ações: cada linha diz o dado que motivou a recomendação e leva ao lugar onde se age.
export function RecommendationList({ items }: { items: Recommendation[] }) {
  return (
    <ol className="border-t border-graphite-200">
      {items.map(item => (
        <li key={item.id} className="border-b border-graphite-200">
          <Link href={item.href} prefetch={false}
            className={cx(focusRing, "group grid gap-x-6 gap-y-2 rounded-md py-5 transition-colors duration-150 sm:grid-cols-[7.5rem_1fr_auto] sm:items-center sm:px-2 hover:bg-white")}>
            <span className="flex items-center gap-2 font-body text-xs font-semibold text-graphite-700">
              <span aria-hidden="true" className={cx("size-2 rounded-full", priorityText[item.priority].dot)} />
              {priorityText[item.priority].label}
            </span>
            <span className="min-w-0">
              <span className="block font-display text-[1.0625rem] leading-snug font-semibold text-ink">{item.title}</span>
              <span className="mt-1 block max-w-[68ch] font-body text-aux text-graphite-600">{item.detail}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 font-body text-aux font-semibold text-cobalt-500 group-hover:text-cobalt-700">
              {item.actionLabel}<Icon name="arrowRight" className="size-4 transition-transform duration-150 group-hover:translate-x-0.5" />
            </span>
          </Link>
        </li>
      ))}
    </ol>
  );
}

// Nota de procedência em linguagem simples (rodapé de bloco).
export function SourceNote({ children }: { children: ReactNode }) {
  return (
    <p className="mt-5 flex items-start gap-2 font-body text-xs text-graphite-600">
      <Icon name="info" className="mt-px size-4 text-graphite-500" /><span className="max-w-[72ch]">{children}</span>
    </p>
  );
}
