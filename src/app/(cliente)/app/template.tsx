import { getOrganizationContext } from "@/lib/organizations/context";
import Link from "next/link";
import { Logo } from "@/components/ui/brand";
import { buttonClass } from "@/components/ui/button";
import { cx, focusRing } from "@/components/ui/cx";
import { fieldClass } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { noticeClass } from "@/components/ui/status";
import { DashboardNavigation } from "./navigation";
import { logout, selectOrganization } from "./actions";

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() ?? "").join("") || "?";
// Popover nativo (<details>): funciona sem JavaScript e com teclado.
const popover = "absolute right-0 z-40 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-card border border-graphite-200 bg-white p-2 text-ink shadow-overlay";
const summaryClass = cx(focusRing, "flex min-h-11 cursor-pointer list-none items-center gap-2.5 rounded-full py-1 pr-2.5 pl-1 transition-colors duration-150 hover:bg-graphite-100 group-open:bg-graphite-100 [&::-webkit-details-marker]:hidden");

// O template renova o cabeçalho/contexto também nas navegações entre módulos.
export default async function AppTemplate({ children }: { children: React.ReactNode }) {
  const { user, isAdmin, loadFailed, organizations, currentOrganization, invalidSelection } = await getOrganizationContext();
  const canSwitch = !loadFailed && organizations.length > 1;
  const organizationChip = (
    <>
      <span aria-hidden="true" className={cx("flex size-8 shrink-0 items-center justify-center rounded-full text-[0.6875rem] font-bold", currentOrganization ? "bg-ink text-paper" : "bg-graphite-100 text-graphite-600")}>
        {currentOrganization ? initials(currentOrganization.name) : <Icon name="building" className="size-4" />}
      </span>
      <span className="hidden min-w-0 flex-col leading-tight sm:flex">
        <span className="text-[0.6875rem] font-medium text-graphite-600">Empresa atual</span>
        <span className="max-w-48 truncate text-aux font-semibold text-ink">{currentOrganization?.name ?? "Nenhuma selecionada"}</span>
      </span>
    </>
  );

  return (
    <div className="min-h-svh bg-paper font-body text-ink">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-field focus:bg-white focus:px-4 focus:py-3 focus:font-semibold focus:shadow-overlay">Pular para o conteúdo</a>

      <header className="sticky top-0 z-30 border-b border-graphite-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-8 px-4 sm:px-6 lg:px-8 xl:flex-nowrap">
          <Link href="/app" prefetch={false} aria-label="ADSCOM — Visão geral" className={cx(focusRing, "flex h-16 shrink-0 items-center rounded-md")}>
            <Logo size={34} />
          </Link>

          <div className="order-last w-full border-t border-graphite-100 xl:order-none xl:w-auto xl:flex-1 xl:border-t-0">
            <DashboardNavigation />
          </div>

          <div className="ml-auto flex min-w-0 items-center gap-1">
            {/* Empresa atual: o nome é sempre visível; a troca só aparece com mais de uma empresa. */}
            {!canSwitch ? (
              <div className="flex min-h-11 min-w-0 items-center gap-2.5 py-1 pr-2.5 pl-1">{organizationChip}</div>
            ) : (
              <details className="group relative min-w-0" open={!currentOrganization ? true : undefined}>
                <summary className={summaryClass} aria-label="Empresa atual — trocar empresa">
                  {organizationChip}
                  <Icon name="chevronDown" className="size-4 text-graphite-500 transition-transform duration-150 group-open:rotate-180" />
                </summary>
                <div className={popover}>
                  <form action={selectOrganization} className="p-2">
                    <label htmlFor="organization" className="block text-aux font-semibold">Selecionar empresa</label>
                    <select key={currentOrganization?.id ?? "none"} id="organization" name="organization_id" required defaultValue={currentOrganization?.id ?? ""}
                      className={cx(fieldClass, "mt-2")}>
                      <option value="" disabled>Escolha uma empresa</option>
                      {organizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}
                    </select>
                    <button type="submit" className={buttonClass({ className: "mt-3 w-full" })}>Aplicar</button>
                  </form>
                </div>
              </details>
            )}

            <span aria-hidden="true" className="mx-1 hidden h-6 w-px bg-graphite-200 sm:block" />

            <details className="group relative">
              <summary className={summaryClass} aria-label="Conta e sessão">
                <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-full border border-graphite-300 bg-white text-xs font-bold text-ink">{(user.email ?? "?")[0]?.toUpperCase()}</span>
                <Icon name="chevronDown" className="size-4 text-graphite-500 transition-transform duration-150 group-open:rotate-180" />
              </summary>
              <div className={popover}>
                <div className="px-3 pt-2 pb-3">
                  <p className="text-xs font-semibold text-cobalt-500">{isAdmin ? "Administrador ADSCOM" : "Conta autenticada"}</p>
                  <p className="mt-0.5 text-aux break-words text-graphite-700">{user.email}</p>
                </div>
                {isAdmin && (
                  <Link prefetch={false} href="/admin" className={cx(focusRing, "flex min-h-11 items-center gap-2.5 rounded-field px-3 text-aux font-semibold hover:bg-graphite-100")}>
                    <Icon name="shield" className="size-[1.0625rem] text-graphite-600" />Administração
                  </Link>
                )}
                <Link href="/" className={cx(focusRing, "flex min-h-11 items-center gap-2.5 rounded-field px-3 text-aux font-semibold text-graphite-700 hover:bg-graphite-100 hover:text-ink")}>
                  <Icon name="nfc" className="size-[1.0625rem] text-graphite-500" />Página do ADSCOM NFC
                </Link>
                <form action={logout} className="mt-1 border-t border-graphite-200 pt-1">
                  <button type="submit" className={cx(focusRing, "flex min-h-11 w-full items-center gap-2.5 rounded-field px-3 text-left text-aux font-semibold hover:bg-danger-50 hover:text-danger-700")}><Icon name="logout" className="size-[1.0625rem]" />Sair</button>
                </form>
              </div>
            </details>
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-7xl px-4 pt-8 pb-20 focus:outline-none sm:px-6 sm:pt-10 lg:px-8" tabIndex={-1}>
        {/* Nome completo da empresa atual (o cabeçalho pode abreviar). Lido também pelos testes HTTP. */}
        <p data-testid="current-organization" className="mb-8 text-aux font-medium break-words text-graphite-600">{currentOrganization?.name ?? "Nenhuma empresa selecionada"}</p>
        {loadFailed ? (
          <p role="alert" className={noticeClass("danger", "mb-8")}>Não foi possível carregar as empresas. Tente novamente.</p>
        ) : (
          <>
            {invalidSelection && <p role="status" className={noticeClass("warning", "mb-8")}>A seleção anterior não está disponível. Confira a empresa atual ou selecione uma empresa permitida.</p>}
            {organizations.length === 0 && <p className={noticeClass("info", "mb-8")}>{isAdmin ? "Nenhuma empresa disponível." : "Nenhuma empresa vinculada à sua conta."}</p>}
            {organizations.length > 1 && !currentOrganization && <p className={noticeClass("info", "mb-8")}>Selecione uma empresa no cabeçalho para definir o contexto do dashboard.</p>}
          </>
        )}
        {children}
      </main>
    </div>
  );
}
