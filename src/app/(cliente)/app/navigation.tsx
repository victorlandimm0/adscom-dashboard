"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon, type IconName } from "@/components/ui/icons";
import { Logo } from "@/components/ui/brand";

// Navegação do Dashboard (V11). A partir de 1280 px: links na barra (só texto, para caber com a empresa e a conta). Abaixo disso: botão de menu que abre
// um <dialog> modal (Esc, clique fora e links fecham; foco volta ao botão; a página não rola atrás).
// Módulos ainda sem conteúdo continuam acessíveis, marcados como "Em breve".
const links: { href: string; label: string; icon: IconName; soon?: boolean }[] = [
  { href: "/app", label: "Visão geral", icon: "overview" },
  { href: "/app/nfc", label: "NFC", icon: "nfc" },
  { href: "/app/presenca", label: "Presença", icon: "presence", soon: true },
  { href: "/app/avaliacoes", label: "Avaliações", icon: "star", soon: true },
  { href: "/app/relatorios", label: "Relatórios", icon: "reports", soon: true },
  { href: "/app/configuracoes", label: "Configurações", icon: "settings", soon: true },
];

// A seção continua destacada nas subpáginas (ex.: /app/nfc/menus mantém NFC ativo).
const inSection = (pathname: string, href: string) => pathname === href || (href !== "/app" && pathname.startsWith(`${href}/`));
const currentAttr = (pathname: string, href: string) => pathname === href ? "page" as const : inSection(pathname, href) ? "true" as const : undefined;

export function DashboardNavigation() {
  const pathname = usePathname();
  return (
    <nav aria-label="Navegação principal" className="hidden xl:ml-4 xl:block">
      <ul className="flex">
        {links.map(({ href, label, soon }) => {
          const active = inSection(pathname, href);
          return (
            <li key={href}>
              <Link href={href} prefetch={false} aria-current={currentAttr(pathname, href)}
                className={cx(focusRing,
                  "relative flex h-16 items-center rounded-md px-2.5 font-body text-aux whitespace-nowrap transition-colors duration-150",
                  "after:absolute after:inset-x-2.5 after:bottom-0 after:h-0.5 after:rounded-full after:transition-colors after:duration-150",
                  active ? "font-semibold text-ink after:bg-cobalt-500" : cx("text-graphite-600 after:bg-transparent hover:text-ink hover:after:bg-graphite-500", soon ? "font-medium" : "font-semibold"))}>
                {label}{soon && <span className="sr-only"> (em breve)</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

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

// Menu do celular/tablet. "account" chega pronto do servidor (e-mail, links e o formulário de saída).
export function MobileMenu({ isAdmin, account }: { isAdmin: boolean; account: ReactNode }) {
  const pathname = usePathname();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => unlockScroll, []);
  const close = () => { unlockScroll(); dialogRef.current?.close(); };
  const item = "relative flex min-h-12 items-center gap-3 border-b border-graphite-100 px-1 text-body font-semibold";

  return (
    <>
      <button type="button" onClick={() => { lockScroll(); dialogRef.current?.showModal(); setOpen(true); }}
        aria-haspopup="dialog" aria-expanded={open} aria-controls="app-menu"
        className={cx(focusRing, "inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink hover:bg-graphite-100 xl:hidden")}>
        <Icon name="bars" className="size-[1.375rem]" /><span className="sr-only">Abrir menu</span>
      </button>
      <dialog id="app-menu" ref={dialogRef} aria-label="Menu do Dashboard" onClose={() => { unlockScroll(); setOpen(false); }}
        onClick={event => { if (event.target === dialogRef.current) close(); }}
        className="fixed inset-x-0 top-0 m-0 h-auto max-h-dvh w-full max-w-none overflow-y-auto overscroll-contain bg-transparent p-0 text-ink backdrop:bg-ink/40">
        <div className="bg-white px-4 pb-5 shadow-overlay sm:px-6">
          <div className="flex h-16 items-center justify-between">
            <Logo size={34} />
            <button type="button" onClick={close} className={cx(focusRing, "inline-flex size-11 items-center justify-center rounded-full bg-graphite-100 text-ink hover:bg-graphite-200")}>
              <Icon name="close" className="size-5" /><span className="sr-only">Fechar menu</span>
            </button>
          </div>
          <nav aria-label="Navegação principal (menu)" className="border-t border-graphite-200">
            <ul>
              {links.map(({ href, label, icon, soon }) => {
                const active = inSection(pathname, href);
                return (
                  <li key={href}>
                    <Link href={href} prefetch={false} onClick={close} aria-current={currentAttr(pathname, href)}
                      className={cx(focusRing, item, "rounded-md", active
                        ? "text-ink before:absolute before:top-3 before:bottom-3 before:-left-4 before:w-[3px] before:rounded-r-full before:bg-cobalt-500 sm:before:-left-6"
                        : "text-graphite-700 hover:text-ink")}>
                      <Icon name={icon} className={cx("size-5", active ? "text-cobalt-500" : "text-graphite-600")} />
                      {label}
                      {soon && <span className="ml-auto rounded-full border border-graphite-200 px-2 py-px text-xs font-semibold text-graphite-600">Em breve</span>}
                    </Link>
                  </li>
                );
              })}
              {isAdmin && (
                <li>
                  <Link href="/admin" prefetch={false} onClick={close} className={cx(focusRing, item, "rounded-md text-graphite-700 hover:text-ink")}>
                    <Icon name="shield" className="size-5 text-cobalt-500" />Administração
                  </Link>
                </li>
              )}
            </ul>
          </nav>
          <div className="mt-4">{account}</div>
        </div>
      </dialog>
    </>
  );
}
