import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass, ButtonLink } from "@/components/ui/button";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon, type IconName } from "@/components/ui/icons";
import { DataTag } from "@/components/ui/simulation";

export type ViewState = "demonstracao" | "desconectado" | "carregando" | "vazio" | "erro";
export const viewStates: { key: ViewState; label: string }[] = [
  { key: "demonstracao", label: "Demonstração (conectado)" },
  { key: "desconectado", label: "Desconectado" },
  { key: "carregando", label: "Carregando" },
  { key: "vazio", label: "Conectado, sem dados" },
  { key: "erro", label: "Erro na conexão" },
];
export const isViewState = (value: unknown): value is ViewState => viewStates.some(state => state.key === value);

// Pré-visualização dos estados da página (só nesta etapa de demonstração).
export function StatePreview({ path, current }: { path: string; current: ViewState }) {
  return (
    <details className="group relative">
      <summary className={cx(focusRing, "flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-full border border-graphite-300 bg-white px-4 font-body text-aux font-semibold text-ink transition-colors duration-150 hover:border-ink [&::-webkit-details-marker]:hidden")}>
        Pré-visualizar estado<Icon name="chevronDown" className="size-4 text-graphite-500 transition-transform duration-150 group-open:rotate-180" />
      </summary>
      <ul className="absolute right-0 z-30 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-card border border-graphite-200 bg-white p-2 shadow-overlay max-sm:right-auto max-sm:left-0">
        {viewStates.map(state => (
          <li key={state.key}>
            <Link href={state.key === "demonstracao" ? path : `${path}?estado=${state.key}`} prefetch={false}
              aria-current={state.key === current ? "true" : undefined}
              className={cx(focusRing, "flex min-h-11 items-center justify-between gap-3 rounded-field px-3 font-body text-aux font-semibold hover:bg-graphite-100",
                state.key === current ? "text-ink" : "text-graphite-700")}>
              {state.label}
              {state.key === current && <Icon name="check" className="size-4 text-cobalt-500" />}
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function StatePanel({ icon, title, children, actions, tags }: { icon: IconName; title: string; children: ReactNode; actions?: ReactNode; tags?: ReactNode }) {
  return (
    <div className="rounded-panel border border-graphite-200 bg-white px-6 py-10 sm:px-12 sm:py-14">
      <div className="flex max-w-2xl flex-col items-start gap-5">
        <span className="flex size-12 items-center justify-center rounded-card bg-ink text-paper"><Icon name={icon} className="size-5" /></span>
        {tags && <div className="flex flex-wrap gap-2">{tags}</div>}
        <h2 className="font-display text-h2 font-semibold text-balance text-ink">{title}</h2>
        <div className="font-body text-body text-graphite-600">{children}</div>
        {actions && <div className="mt-2 flex w-full flex-wrap gap-3 max-sm:[&>*]:w-full">{actions}</div>}
      </div>
    </div>
  );
}

const promises: { icon: IconName; title: string; text: string }[] = [
  { icon: "star", title: "Avaliações", text: "Nota, distribuição por estrelas e o que ainda espera resposta." },
  { icon: "presence", title: "Presença", text: "Pesquisa, Maps, termos buscados e concorrentes por perto." },
  { icon: "reports", title: "Relatórios", text: "Comparações entre períodos e unidades, e o desempenho das placas NFC." },
  { icon: "target", title: "Visão geral", text: "Resumo, prioridades e metas do trimestre." },
];

// Estado real de hoje para quem não conectou o Perfil da Empresa; em produção, será o padrão.
export function DisconnectedState({ path, children }: { path: string; children?: ReactNode }) {
  return (
    <StatePanel icon="plug" title="Conecte o Perfil da Empresa no Google"
      tags={<><DataTag kind="concept" /><DataTag kind="contract" /></>}
      actions={<>
        <button type="button" disabled className={buttonClass()} title="Conceito: a conexão com o Google ainda não existe.">Conectar Perfil da Empresa</button>
        <ButtonLink href={path} variant="secondary">Ver demonstração simulada</ButtonLink>
      </>}>
      {children ?? <p>Com o perfil conectado, o painel mostra a sua reputação, as buscas e a concorrência no Google, e o que fazer a seguir. Nenhuma conta Google está conectada agora.</p>}
      <ul className="mt-6 grid gap-4 sm:grid-cols-2">
        {promises.map(item => (
          <li key={item.title} className="flex gap-3">
            <Icon name={item.icon} className="mt-0.5 size-[1.0625rem] text-cobalt-500" />
            <span><span className="block font-semibold text-ink">{item.title}</span><span className="text-aux">{item.text}</span></span>
          </li>
        ))}
      </ul>
    </StatePanel>
  );
}

export function EmptyConnectedState({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <StatePanel icon="info" title={title} tags={<DataTag kind="simulated" />} actions={action}>{children}</StatePanel>;
}

export function ErrorState({ path, retry }: { path: string; retry?: ReactNode }) {
  return (
    <div role="alert">
      <StatePanel icon="alert" title="Não foi possível carregar os dados do Google"
        actions={retry ?? <ButtonLink href={path} variant="primary"><Icon name="refresh" className="size-4" />Tentar novamente</ButtonLink>}>
        <p>A consulta ao Google não respondeu. Nada foi alterado no seu perfil. Tente de novo em alguns minutos; se continuar, fale com a equipe ADSCOM.</p>
      </StatePanel>
    </div>
  );
}

// Esqueleto genérico, sem números, para a troca não pular.
export function LoadingState() {
  const bar = "rounded-full bg-graphite-200 motion-safe:animate-pulse";
  return (
    <div aria-busy="true" className="grid gap-14 [&>*]:min-w-0">
      <p role="status" className="sr-only">Carregando dados…</p>
      <div className="rounded-panel bg-graphite-100 px-6 py-8 sm:px-10 sm:py-10">
        <div className={cx(bar, "h-4 w-40")} />
        <div className={cx(bar, "mt-6 h-8 w-full max-w-xl")} />
        <div className={cx(bar, "mt-3 h-8 w-2/3 max-w-md")} />
        <div className="mt-10 grid grid-cols-2 gap-6 lg:grid-cols-4">
          {[0, 1, 2, 3].map(index => <div key={index}><div className={cx(bar, "h-3 w-24")} /><div className={cx(bar, "mt-3 h-7 w-16")} /></div>)}
        </div>
      </div>
      <div className="grid gap-4">
        {[0, 1, 2].map(index => <div key={index} className="h-16 rounded-card bg-graphite-100 motion-safe:animate-pulse" />)}
      </div>
    </div>
  );
}
