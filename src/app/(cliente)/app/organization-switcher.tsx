"use client";

import { useEffect, useRef, useState } from "react";
import { cx, focusRing } from "@/components/ui/cx";
import { fillActionClass, FillLayer } from "@/components/ui/button";
import { Icon } from "@/components/ui/icons";
import { selectOrganization } from "./actions";

// Seletor de empresa (V11): <dialog> modal nativo. Esc, clique fora e "Fechar" fecham; o foco fica
// preso no diálogo e volta ao botão que o abriu. Desktop: painel ancorado à direita, dentro da tela.
// Celular: folha inferior com área segura. A lista rola por dentro, com altura limitada.
// A escolha continua sendo validada no servidor (selectOrganization) e pela RLS.

export const organizationDialogId = "organization-selector";
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() ?? "").join("") || "?";

function lockScroll() {
  const root = document.documentElement;
  const scrollbar = window.innerWidth - root.clientWidth;
  root.style.overflow = "hidden";
  if (scrollbar > 0) root.style.paddingRight = `${scrollbar}px`;
}
function unlockScroll() {
  const root = document.documentElement;
  root.style.removeProperty("overflow");
  root.style.removeProperty("padding-right");
}
function openDialog() {
  const dialog = document.getElementById(organizationDialogId);
  if (!(dialog instanceof HTMLDialogElement) || dialog.open) return;
  lockScroll();
  dialog.showModal();
  // Foco na empresa atual (ou na primeira), como num grupo de opções.
  dialog.querySelector<HTMLInputElement>("input:checked, input[type=radio]")?.focus();
}

export function OrganizationSwitcher({ organizations, currentId }: {
  organizations: { id: string; name: string }[]; currentId: string | null;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const current = organizations.find(organization => organization.id === currentId) ?? null;
  useEffect(() => unlockScroll, []);
  const close = () => { unlockScroll(); dialogRef.current?.close(); };

  return (
    <>
      <button type="button" onClick={() => { openDialog(); setOpen(true); }} aria-haspopup="dialog" aria-expanded={open} aria-controls={organizationDialogId} title={current?.name}
        className={cx(focusRing, "flex min-h-11 min-w-0 items-center gap-2.5 rounded-full xl:shrink-0 border border-graphite-200 bg-white py-1 pr-2.5 pl-1 text-left transition-colors duration-150 hover:border-graphite-300 hover:bg-graphite-50 xl:border-transparent xl:bg-transparent")}>
        <span aria-hidden="true" className={cx("flex size-8 shrink-0 items-center justify-center rounded-full text-[0.6875rem] font-bold", current ? "bg-ink text-paper" : "bg-graphite-100 text-graphite-600")}>
          {current ? initials(current.name) : <Icon name="building" className="size-4" />}
        </span>
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="hidden text-[0.6875rem] font-medium text-graphite-600 xl:block">Empresa atual</span>
          <span className="max-w-32 truncate text-aux font-semibold text-ink sm:max-w-48 xl:max-w-36">{current?.name ?? "Selecionar empresa"}</span>
        </span>
        <Icon name="chevronDown" className="size-4 shrink-0 text-graphite-600" />
        <span className="sr-only"> — trocar empresa</span>
      </button>

      <dialog id={organizationDialogId} ref={dialogRef} aria-labelledby="organization-selector-title"
        onClose={() => { unlockScroll(); setOpen(false); }}
        onClick={event => { if (event.target === dialogRef.current) close(); }}
        className={cx("m-0 max-h-none max-w-none bg-transparent p-0 text-ink backdrop:bg-ink/40",
          "fixed inset-x-0 top-auto bottom-0 w-full",
          "sm:inset-x-auto sm:top-[4.5rem] sm:right-[max(1rem,calc((100vw-80rem)/2+2rem))] sm:bottom-auto sm:w-[22rem] sm:backdrop:bg-ink/10")}>
        <form action={selectOrganization}
          className="flex max-h-[85dvh] flex-col rounded-t-panel bg-white px-4 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-overlay sm:max-h-[min(32rem,calc(100dvh-6rem))] sm:rounded-card sm:border sm:border-graphite-200 sm:px-2 sm:pt-2 sm:pb-2">
          <span aria-hidden="true" className="mx-auto mb-3 h-1 w-10 shrink-0 rounded-full bg-graphite-300 sm:hidden" />
          <div className="flex shrink-0 items-start justify-between gap-3 sm:px-2 sm:pt-1">
            <div>
              <h2 id="organization-selector-title" className="font-display text-[1.0625rem] font-semibold">Selecionar empresa</h2>
              <p className="mt-0.5 text-xs text-graphite-600">{organizations.length} empresas disponíveis para a sua conta.</p>
            </div>
            <button type="button" onClick={close} className={cx(focusRing, "-mt-1 -mr-1 inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink hover:bg-graphite-100")}>
              <Icon name="close" className="size-5" /><span className="sr-only">Fechar</span>
            </button>
          </div>
          <fieldset className="mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <legend className="sr-only">Empresas da sua conta</legend>
            {organizations.map(organization => (
              <label key={organization.id}
                className="flex min-h-14 cursor-pointer items-center gap-3 rounded-field border-b border-graphite-100 px-1 last:border-b-0 hover:bg-graphite-50 has-focus-visible:outline-2 has-focus-visible:outline-offset-[-2px] has-focus-visible:outline-cobalt-500 has-focus-visible:outline-solid sm:min-h-12 sm:px-2">
                <span aria-hidden="true" className={cx("flex size-8 shrink-0 items-center justify-center rounded-full text-[0.6875rem] font-bold",
                  organization.id === currentId ? "bg-ink text-paper" : "bg-graphite-100 text-graphite-700")}>{initials(organization.name)}</span>
                <span className="min-w-0 flex-1 text-aux font-semibold break-words">{organization.name}</span>
                <input type="radio" name="organization_id" value={organization.id} defaultChecked={organization.id === currentId} required
                  className="size-5 shrink-0 accent-cobalt-500 focus:outline-none" />
              </label>
            ))}
          </fieldset>
          <button type="submit" className={fillActionClass({ className: "mt-3 w-full shrink-0" })}>
            <FillLayer />Usar esta empresa
          </button>
        </form>
      </dialog>
    </>
  );
}

// Abre o mesmo seletor a partir do conteúdo da página (estado "empresa não selecionada").
export function OpenOrganizationSelector({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <button type="button" onClick={openDialog} aria-haspopup="dialog" aria-controls={organizationDialogId} className={className}>
      {children}
    </button>
  );
}
