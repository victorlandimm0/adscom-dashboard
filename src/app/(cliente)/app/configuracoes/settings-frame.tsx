import type { ReactNode } from "react";
import { EmptyState, PageHeader, Tabs } from "@/components/ui/layout";
import { noticeClass } from "@/components/ui/status";

// Moldura de Configurações (Ecossistema, Etapa 2, 27/11/2026). Tudo aqui é leitura: alterações de empresa,
// unidades e acessos continuam com a equipe ADSCOM (Administração). O <h1> é testado pelos testes HTTP.
const sections = [
  { id: "empresa", href: "/app/configuracoes", label: "Empresa" },
  { id: "unidades", href: "/app/configuracoes/unidades", label: "Unidades" },
  { id: "acesso", href: "/app/configuracoes/acesso", label: "Acesso" },
  { id: "cobranca", href: "/app/configuracoes/cobranca", label: "Cobrança" },
] as const;

export type SettingsSection = (typeof sections)[number]["id"];

export function SettingsFrame({ current, hasOrganization, children }: { current: SettingsSection; hasOrganization: boolean; children: ReactNode }) {
  return (
    <section aria-labelledby="page-title">
      <PageHeader title="Configurações" description="Os dados da empresa atual e de quem tem acesso. Para alterar algo, fale com a equipe ADSCOM." />
      <div className="-mt-4 mb-10">
        <Tabs fill label="Seções de Configurações" items={sections.map(section => ({ href: section.href, label: section.label, active: section.id === current }))} />
      </div>
      {hasOrganization ? children : (
        <EmptyState icon="building" title="Nenhuma empresa selecionada">
          <p>Selecione uma empresa no topo da página para ver as configurações dela.</p>
        </EmptyState>
      )}
    </section>
  );
}

const dateFormat = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Sao_Paulo" });
export const formatDate = (value: string) => dateFormat.format(new Date(value));
export const plural = (count: number, one: string, many: string) => `${count.toLocaleString("pt-BR")} ${count === 1 ? one : many}`;

// Linha de fato (rótulo à esquerda, valor à direita) usada nas três seções reais.
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 py-4 sm:flex-row sm:items-baseline sm:justify-between sm:gap-6">
      <dt className="font-body text-aux text-graphite-600">{label}</dt>
      <dd className="font-body text-body font-semibold text-ink sm:text-right">{children}</dd>
    </div>
  );
}

export function Unavailable({ what }: { what: string }) {
  return <p role="status" className={noticeClass("warning")}>Não foi possível carregar {what} agora. Recarregue a página para tentar de novo.</p>;
}
