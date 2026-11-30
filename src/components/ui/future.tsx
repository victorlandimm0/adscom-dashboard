import type { ReactNode } from "react";
import { ButtonLink } from "./button";
import { Icon } from "./icons";

// Página de produto ou recurso FUTURO (Ecossistema, Etapa 1, 27/11/2026). Um único modelo para todo o Dashboard:
// selo "Em breve", título, o que está planejado e uma ilustração em moldura tracejada (o tracejado é a marca do
// "ainda não existe"). Sem formulário, sem botão que finja funcionar e sem lima (lima é só para o que está no ar).
export function FutureFeature({ title, description, status, points, illustration, aside }: {
  title: string; description: ReactNode; status: ReactNode; points: ReactNode[]; illustration: ReactNode; aside?: ReactNode;
}) {
  return (
    <section aria-labelledby="page-title" className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:items-center lg:gap-16 [&>*]:min-w-0">
      <div className="motion-safe:animate-fade-in">
        <p className="inline-flex items-center gap-2 rounded-full border border-dashed border-graphite-300 px-3 py-1 font-body text-xs font-semibold text-graphite-700">
          <span aria-hidden="true" className="size-1.5 rounded-full border border-graphite-500" />Em breve
        </p>
        <h1 id="page-title" className="mt-5 font-display text-[2.5rem] leading-[1.02] font-bold tracking-[-0.045em] text-ink sm:text-[3.25rem]">{title}</h1>
        <p className="mt-4 max-w-xl font-body text-[1.0625rem] leading-relaxed text-graphite-700">{description}</p>

        <h2 className="mt-9 font-display text-aux font-semibold text-ink">O que está planejado</h2>
        <ul className="mt-3 max-w-xl divide-y divide-graphite-200 border-y border-graphite-200">
          {points.map((point, index) => (
            <li key={index} className="flex gap-3 py-3.5 font-body text-aux leading-relaxed text-graphite-700">
              {/* Marcador vazado, não um "check": o item é plano, ainda não entregue. */}
              <span aria-hidden="true" className="mt-[0.5625rem] size-1.5 shrink-0 rounded-full border border-cobalt-500" />{point}
            </li>
          ))}
        </ul>
        <p className="mt-5 max-w-xl font-body text-xs leading-relaxed text-graphite-600">{status}</p>
        <div className="mt-7 flex flex-wrap items-center gap-3">
          <ButtonLink href="/app" variant="secondary"><Icon name="arrowLeft" className="size-4" />Voltar para a Visão geral</ButtonLink>
          {aside}
        </div>
      </div>

      <figure className="relative rounded-panel border border-dashed border-graphite-300 bg-white/60 p-4 sm:p-6">
        <figcaption className="absolute -top-3 left-5 rounded-full border border-graphite-200 bg-paper px-2.5 py-0.5 font-body text-xs font-semibold text-graphite-600">Ilustração</figcaption>
        <div aria-hidden="true" className="pointer-events-none select-none">{illustration}</div>
      </figure>
    </section>
  );
}

// Variante em bloco, para um recurso futuro DENTRO de uma página real (ex.: Convites em Configurações > Acesso).
// Mesma linguagem: tracejado, selo "Em breve", ilustração rotulada; sem formulário nem botão falso.
export function FuturePanel({ title, children, illustration }: { title: string; children: ReactNode; illustration?: ReactNode }) {
  return (
    <section aria-label={`${title} (em breve)`} className="grid gap-6 rounded-panel border border-dashed border-graphite-300 p-5 sm:p-7 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:items-center md:gap-10 [&>*]:min-w-0">
      <div>
        <p className="inline-flex items-center gap-2 rounded-full border border-dashed border-graphite-300 px-2.5 py-0.5 font-body text-xs font-semibold text-graphite-700">
          <span aria-hidden="true" className="size-1.5 rounded-full border border-graphite-500" />Em breve
        </p>
        <h2 className="mt-3 font-display text-h3 font-semibold text-ink">{title}</h2>
        <div className="mt-2 max-w-md space-y-2 font-body text-aux leading-relaxed text-graphite-700">{children}</div>
      </div>
      {illustration && (
        <figure className="relative rounded-card bg-white/70 p-4">
          <figcaption className="mb-3 font-body text-xs font-semibold text-graphite-600">Ilustração</figcaption>
          <div aria-hidden="true" className="pointer-events-none select-none">{illustration}</div>
        </figure>
      )}
    </section>
  );
}
