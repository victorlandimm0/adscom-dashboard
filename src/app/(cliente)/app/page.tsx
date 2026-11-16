import Link from "next/link";
import { getOrganizationContext } from "@/lib/organizations/context";
import { Steps } from "@/components/ui/brand";
import { ButtonLink } from "@/components/ui/button";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon, type IconName } from "@/components/ui/icons";
import { PageHeader } from "@/components/ui/layout";
import { noticeClass } from "@/components/ui/status";
import { panelClass } from "@/components/ui/surface";

const available: { href: string; title: string; text: string; icon: IconName }[] = [
  { href: "/app/nfc", title: "Placas NFC", text: "Consulte as placas da empresa, o destino publicado de cada uma e revise novos destinos.", icon: "plate" },
  { href: "/app/nfc/menus", title: "Menu Digital", text: "Reúna os links do estabelecimento em uma página aberta pela placa NFC ou pelo QR Code.", icon: "menu" },
];
const upcoming: { href: string; title: string; icon: IconName }[] = [
  { href: "/app/presenca", title: "Presença", icon: "presence" },
  { href: "/app/avaliacoes", title: "Avaliações", icon: "star" },
  { href: "/app/relatorios", title: "Relatórios", icon: "reports" },
  { href: "/app/configuracoes", title: "Configurações", icon: "settings" },
];

export default async function AppPage({ searchParams }: {
  searchParams: Promise<{ logout?: string; selection?: string }>;
}) {
  // A página também valida sessão/contexto; o layout não é a barreira de autorização.
  await getOrganizationContext();
  const params = await searchParams;
  return (
    <>
      {params.logout === "failed" && <p role="alert" className={noticeClass("danger", "mb-8")}>Não foi possível sair. Tente novamente.</p>}
      {params.selection === "failed" && <p role="alert" className={noticeClass("danger", "mb-8")}>Não foi possível selecionar a empresa. Escolha uma empresa disponível e tente novamente.</p>}
      <section aria-labelledby="page-title">
        <PageHeader title="Visão geral" description="Acompanhe a presença e a evolução digital da sua empresa em um só lugar." />

        <div className={cx(panelClass, "relative overflow-hidden px-6 py-10 sm:px-12 sm:py-14")}>
          <Steps className="pointer-events-none absolute -right-4 -bottom-8 hidden h-52 w-64 text-cobalt-500 opacity-90 md:block" />
          <div className="relative max-w-xl">
            <p className="flex items-center gap-2 text-aux font-medium text-graphite-300"><span aria-hidden="true" className="size-1.5 rounded-full bg-lime" />Área NFC disponível</p>
            <p className="mt-4 font-display text-[1.75rem] leading-[1.12] font-bold tracking-[-0.03em] sm:text-[2.25rem]">Suas placas e seu Menu Digital, num só lugar.</p>
            <p className="mt-4 text-body text-graphite-300">A visão geral da empresa será implementada em uma etapa futura. Nenhum indicador é exibido antes de existir dado real.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <ButtonLink href="/app/nfc" variant="inverse">Abrir NFC<Icon name="arrowRight" className="size-4" /></ButtonLink>
              <ButtonLink href="/app/nfc/menus" variant="inverse-outline">Menus Digitais</ButtonLink>
            </div>
          </div>
        </div>

        <h2 className="mt-14 font-display text-h3 font-semibold">Disponível agora</h2>
        <ul className="mt-4 border-t border-graphite-200">
          {available.map(item => (
            <li key={item.href} className="border-b border-graphite-200">
              <Link href={item.href} prefetch={false}
                className={cx(focusRing, "group flex items-center gap-5 rounded-md py-6 transition-colors duration-150 sm:px-2 hover:bg-white")}>
                <span className="flex size-11 shrink-0 items-center justify-center rounded-card bg-ink text-paper"><Icon name={item.icon} className="size-5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block font-display text-[1.0625rem] font-semibold">{item.title}</span>
                  <span className="mt-1 block text-aux text-graphite-600">{item.text}</span>
                </span>
                <Icon name="arrowRight" className="size-5 text-graphite-500 transition-transform duration-150 group-hover:translate-x-1 group-hover:text-cobalt-500" />
              </Link>
            </li>
          ))}
        </ul>

        <h2 className="mt-14 font-display text-h3 font-semibold">Em preparação</h2>
        <p className="mt-1 text-aux text-graphite-600">Módulos previstos para etapas futuras. Ainda sem dados.</p>
        <ul className="mt-5 grid gap-x-8 gap-y-1 sm:grid-cols-2 lg:grid-cols-4">
          {upcoming.map(item => (
            <li key={item.href}>
              <Link href={item.href} prefetch={false}
                className={cx(focusRing, "flex min-h-12 items-center gap-3 rounded-md text-aux text-graphite-600 transition-colors duration-150 hover:text-ink")}>
                <Icon name={item.icon} className="size-[1.0625rem]" />
                <span className="font-semibold">{item.title}</span>
                <span className="ml-auto text-xs text-graphite-600">Em breve</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
