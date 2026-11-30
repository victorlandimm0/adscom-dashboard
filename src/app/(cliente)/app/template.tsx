import { getOrganizationContext } from "@/lib/organizations/context";
import Link from "next/link";
import { Logo, LogoMark } from "@/components/ui/brand";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icons";
import { noticeClass } from "@/components/ui/status";
import { DashboardNavigation, MobileMenu } from "./navigation";
import { OrganizationSwitcher } from "./organization-switcher";
import { logout } from "./actions";

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() ?? "").join("") || "?";
// Popover nativo (<details>) do menu da conta no desktop: funciona sem JavaScript e com teclado.
const popover = "absolute right-0 z-40 mt-2 w-80 origin-top-right motion-safe:animate-pop max-w-[calc(100vw-2rem)] rounded-card border border-graphite-200 bg-white p-2 text-ink shadow-overlay";
const summaryClass = cx(focusRing, "flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-full py-1 pr-2.5 pl-1 transition-colors duration-150 hover:bg-graphite-100 group-open:bg-graphite-100 [&::-webkit-details-marker]:hidden");
const menuLink = cx(focusRing, "flex min-h-11 items-center gap-2.5 rounded-field px-3 text-aux font-semibold text-graphite-700 transition-colors duration-150 hover:bg-graphite-100 hover:text-ink");

// O template renova o cabeçalho/contexto também nas navegações entre módulos.
// V11: uma linha só em qualquer largura. Ecossistema (Etapa 1): espaços na barra a partir de 1280 px; abaixo disso, folha.
export default async function AppTemplate({ children }: { children: React.ReactNode }) {
  const { user, isAdmin, loadFailed, organizations, currentOrganization, invalidSelection } = await getOrganizationContext();
  const canSwitch = !loadFailed && organizations.length > 1;
  const email = user.email ?? "";
  const logoutForm = (className?: string) => (
    <form action={logout} className={className}>
      <button type="submit" className={cx(focusRing, "flex min-h-11 w-full items-center gap-2.5 rounded-field px-3 text-left text-aux font-semibold hover:bg-danger-50 hover:text-danger-700")}><Icon name="logout" className="size-[1.0625rem]" />Sair</button>
    </form>
  );
  const identity = (
    <div className="px-3 pt-2 pb-3">
      <p className="text-xs font-semibold text-cobalt-500">{isAdmin ? "Administrador ADSCOM" : "Conta autenticada"}</p>
      <p className="mt-0.5 text-aux break-words text-graphite-700">{email}</p>
    </div>
  );
  // Configurações ficam no menu da conta (Ecossistema, Etapa 1): é onde se procura configuração.
  const commercialLink = (
    <>
      <Link href="/app/configuracoes" prefetch={false} className={menuLink}><Icon name="settings" className="size-[1.0625rem] text-graphite-600" />Configurações</Link>
      <Link href="/" className={menuLink}><Icon name="nfc" className="size-[1.0625rem] text-graphite-600" />Página do ADSCOM NFC</Link>
    </>
  );

  return (
    <div className="min-h-svh bg-paper font-body text-ink">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-field focus:bg-white focus:px-4 focus:py-3 focus:font-semibold focus:shadow-overlay">Pular para o conteúdo</a>

      <header className="sticky top-0 z-30 border-b border-graphite-200 bg-white">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:gap-6 sm:px-6 lg:px-8">
          <Link href="/app" prefetch={false} aria-label="ADSCOM — Visão geral" className={cx(focusRing, "flex min-h-11 shrink-0 items-center rounded-md")}>
            <span className="sm:hidden"><LogoMark size={34} /></span>
            <span className="hidden sm:block"><Logo size={34} /></span>
          </Link>

          <DashboardNavigation />

          <div className="ml-auto flex min-w-0 items-center gap-1 sm:gap-2">
            {isAdmin && (
              <Link href="/admin" prefetch={false} className={cx(focusRing, "hidden min-h-11 items-center gap-2 rounded-md px-3 text-aux font-semibold whitespace-nowrap text-ink hover:bg-graphite-100 xl:flex")}>
                <Icon name="shield" className="size-[1.0625rem] text-cobalt-500" />Administração
              </Link>
            )}
            {isAdmin && <span aria-hidden="true" className="mx-1 hidden h-6 w-px bg-graphite-200 xl:block" />}

            {canSwitch ? (
              <OrganizationSwitcher organizations={organizations.map(({ id, name }) => ({ id, name }))} currentId={currentOrganization?.id ?? null} />
            ) : currentOrganization ? (
              <div className="flex min-h-11 min-w-0 items-center gap-2.5 py-1 pr-2.5 pl-1" title={currentOrganization.name}>
                <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-ink text-[0.6875rem] font-bold text-paper">{initials(currentOrganization.name)}</span>
                <span className="flex min-w-0 flex-col leading-tight">
                  <span className="hidden text-[0.6875rem] font-medium text-graphite-600 xl:block">Empresa atual</span>
                  <span className="max-w-32 truncate text-aux font-semibold text-ink sm:max-w-48 xl:max-w-36">{currentOrganization.name}</span>
                </span>
              </div>
            ) : null}

            <span aria-hidden="true" className="mx-1 hidden h-6 w-px bg-graphite-200 xl:block" />

            <details className="group relative hidden xl:block">
              <summary className={summaryClass} aria-label="Conta e sessão">
                <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-full border border-graphite-300 bg-white text-xs font-bold text-ink">{(email || "?")[0]?.toUpperCase()}</span>
                <Icon name="chevronDown" className="size-4 text-graphite-600 transition-transform duration-150 group-open:rotate-180" />
              </summary>
              <div className={popover}>
                {identity}
                {commercialLink}
                {logoutForm("mt-1 border-t border-graphite-200 pt-1")}
              </div>
            </details>

            <MobileMenu isAdmin={isAdmin} account={
              <div className="rounded-card border border-graphite-200 p-1">
                {identity}
                {commercialLink}
                {logoutForm("mt-1 border-t border-graphite-200 pt-1")}
              </div>
            } />
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-7xl px-4 pt-6 pb-16 focus:outline-none sm:px-6 sm:pt-10 sm:pb-20 lg:px-8" tabIndex={-1}>
        {/* Nome completo da empresa atual (o cabeçalho pode abreviar). Lido também pelos testes HTTP. */}
        <p data-testid="current-organization" className="mb-4 text-aux font-medium break-words text-graphite-600 sm:mb-6">{currentOrganization?.name ?? "Nenhuma empresa selecionada"}</p>
        {loadFailed ? (
          <p role="alert" className={noticeClass("danger", "mb-8")}>Não foi possível carregar as empresas. Tente novamente.</p>
        ) : (
          <>
            {invalidSelection && <p role="status" className={noticeClass("warning", "mb-8")}>A seleção anterior não está disponível. Confira a empresa atual ou selecione uma empresa permitida.</p>}
            {organizations.length === 0 && <p className={noticeClass("info", "mb-8")}>{isAdmin ? "Nenhuma empresa disponível." : "Nenhuma empresa vinculada à sua conta."}</p>}
          </>
        )}
        {children}
      </main>
    </div>
  );
}
