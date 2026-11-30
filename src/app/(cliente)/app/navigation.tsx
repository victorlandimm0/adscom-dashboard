"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icons";
import { Logo } from "@/components/ui/brand";
import { activeSection, activeSpace, spaces } from "@/lib/dashboard/spaces";

// Navegação por espaços (Ecossistema, Etapa 1, 27/11/2026): Visão geral, Inteligência, NFC, Agent e Solutions.
// A partir de 1280 px: um link por espaço na barra, com um único indicador cobalto que desliza até o espaço ativo.
// Abaixo disso: botão de menu que abre uma folha (<dialog> modal) com os espaços e as suas seções.
// Agent e Solutions ainda não existem como produto: continuam acessíveis e anunciados como "em breve".

// Marca que pulsa enquanto a navegação daquele link está pendente (useLinkStatus precisa estar dentro do Link).
function PendingMark({ className }: { className?: string }) {
  const { pending } = useLinkStatus();
  return <span aria-hidden="true" className={cx("rounded-full bg-cobalt-500 transition-opacity duration-150", pending ? "opacity-100 motion-safe:animate-link-pending" : "opacity-0", className)} />;
}

type Bar = { x: number; width: number };
// Última posição do indicador nesta aba do navegador (sobrevive à remontagem do template; nunca vai ao servidor).
let lastBar: Bar | null = null;

export function DashboardNavigation() {
  const pathname = usePathname();
  const current = activeSpace(pathname);
  const listRef = useRef<HTMLUListElement>(null);
  const [bar, setBar] = useState<Bar | null>(null);
  const [glide, setGlide] = useState(false);

  // O template remonta o cabeçalho a cada navegação. O indicador nasce onde estava (lastBar) e, no quadro
  // seguinte, desliza até o espaço novo. Na primeira carga, ele só aparece no lugar.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const read = (): Bar | null => {
      const active = list.querySelector<HTMLElement>("a[data-active]");
      return active && active.offsetWidth > 0 ? { x: active.offsetLeft, width: active.offsetWidth } : null;
    };
    const next = read();
    let frame = 0;
    if (next && lastBar && (lastBar.x !== next.x || lastBar.width !== next.width)) {
      setBar(lastBar);
      // lastBar só muda quando o deslize começa: o efeito pode rodar duas vezes (modo estrito) sem perder a origem.
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => { lastBar = next; setGlide(true); setBar(next); }); });
    } else {
      setBar(next);
      lastBar = next;
      frame = requestAnimationFrame(() => setGlide(true));
    }
    // A primeira notificação do ResizeObserver chega logo ao observar: ignorada, para não atropelar o deslize.
    let initial = true;
    const observer = new ResizeObserver(() => { if (initial) { initial = false; return; } const size = read(); lastBar = size; setBar(size); });
    observer.observe(list);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); };
  }, [current]);

  return (
    <nav aria-label="Navegação principal" className="hidden xl:ml-4 xl:block">
      <ul ref={listRef} className="relative flex">
        {spaces.map(({ id, href, label, soon }) => {
          const active = id === current;
          return (
            <li key={id}>
              <Link href={href} prefetch={false} aria-current={active ? (pathname === href ? "page" : "true") : undefined} data-active={active || undefined}
                className={cx(focusRing,
                  "relative flex h-16 items-center rounded-md px-3 font-body text-aux whitespace-nowrap transition-colors duration-200 ease-out-soft",
                  // Até o indicador ser medido (ou sem JavaScript), o próprio link desenha a marca do espaço ativo.
                  "after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:transition-colors after:duration-200",
                  active ? cx("font-semibold text-ink", bar ? "after:bg-transparent" : "after:bg-cobalt-500")
                    : cx("text-graphite-600 after:bg-transparent hover:text-ink hover:after:bg-graphite-300", soon ? "font-medium" : "font-semibold"))}>
                {label}
                {soon && <span className="sr-only"> (em breve)</span>}
                <PendingMark className="absolute top-4 right-1.5 size-1" />
              </Link>
            </li>
          );
        })}
      </ul>
      {bar && (
        <span aria-hidden="true" className={cx("pointer-events-none relative -mt-0.5 block h-0.5 rounded-full bg-cobalt-500", glide && "transition-[transform,width] duration-300 ease-out-soft")}
          style={{ width: bar.width - 24, transform: `translateX(${bar.x + 12}px)` }} />
      )}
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

// Menu do celular/tablet: folha que sobe do rodapé. "account" chega pronto do servidor (e-mail, links e o formulário de saída).
export function MobileMenu({ isAdmin, account }: { isAdmin: boolean; account: ReactNode }) {
  const pathname = usePathname();
  const current = activeSpace(pathname);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => unlockScroll, []);
  const close = () => { unlockScroll(); dialogRef.current?.close(); };
  const row = "relative flex min-h-12 items-center gap-3 rounded-field px-2 text-body font-semibold transition-colors duration-150";

  return (
    <>
      <button ref={triggerRef} type="button" onClick={() => { lockScroll(); dialogRef.current?.showModal(); setOpen(true); }}
        aria-haspopup="dialog" aria-expanded={open} aria-controls="app-menu"
        className={cx(focusRing, "inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink transition-[background-color,transform] duration-150 hover:bg-graphite-100 active:scale-95 xl:hidden")}>
        <Icon name="bars" className="size-[1.375rem]" /><span className="sr-only">Abrir menu</span>
      </button>
      <dialog id="app-menu" ref={dialogRef} aria-label="Menu do Dashboard" onClose={() => { unlockScroll(); setOpen(false); triggerRef.current?.focus(); }}
        onClick={event => { if (event.target === dialogRef.current) close(); }}
        className="fixed inset-x-0 top-auto bottom-0 m-0 max-h-[88dvh] w-full max-w-none overflow-y-auto overscroll-contain rounded-t-panel bg-white p-0 text-ink shadow-overlay backdrop:bg-ink/45 open:motion-safe:animate-sheet-up backdrop:motion-safe:animate-fade-in">
        <div className="px-4 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-6">
          <span aria-hidden="true" className="mx-auto block h-1 w-10 rounded-full bg-graphite-200" />
          <div className="flex h-14 items-center justify-between">
            <Logo size={30} />
            <button type="button" onClick={close} className={cx(focusRing, "inline-flex size-11 items-center justify-center rounded-full bg-graphite-100 text-ink transition-colors hover:bg-graphite-200")}>
              <Icon name="close" className="size-5" /><span className="sr-only">Fechar menu</span>
            </button>
          </div>
          <nav aria-label="Navegação principal (menu)">
            <ul className="space-y-0.5">
              {spaces.map(space => {
                const active = space.id === current;
                const section = active ? activeSection(pathname, space) : null;
                return (
                  <li key={space.id}>
                    <Link href={space.href} prefetch={false} onClick={close} aria-current={active && pathname === space.href ? "page" : active ? "true" : undefined}
                      className={cx(focusRing, row, active ? "bg-graphite-100 text-ink" : "text-graphite-700 hover:bg-graphite-100/60 hover:text-ink")}>
                      <span aria-hidden="true" className={cx("flex size-8 items-center justify-center rounded-full transition-colors duration-200", active ? "bg-ink text-paper" : "bg-graphite-100 text-graphite-700")}>
                        <Icon name={space.icon} className="size-[1.0625rem]" />
                      </span>
                      {space.label}
                      {space.soon && <span className="ml-auto rounded-full border border-dashed border-graphite-300 px-2 py-px text-xs font-semibold text-graphite-600">Em breve</span>}
                      <PendingMark className={cx("size-1.5", space.soon ? "ml-2" : "ml-auto")} />
                    </Link>
                    {space.sections.length > 1 && (
                      <ul className="mt-0.5 mb-1.5 ml-[1.5rem] border-l border-graphite-200 pl-4">
                        {space.sections.map(item => {
                          const here = item.href === section;
                          return (
                            <li key={item.href}>
                              <Link href={item.href} prefetch={false} onClick={close} aria-current={here && pathname === item.href ? "page" : here ? "true" : undefined}
                                className={cx(focusRing, "relative flex min-h-11 items-center rounded-field px-2 text-aux font-semibold transition-colors duration-150",
                                  here ? "text-ink before:absolute before:top-3 before:bottom-3 before:-left-[1.0625rem] before:w-0.5 before:rounded-full before:bg-cobalt-500" : "text-graphite-600 hover:text-ink")}>
                                {item.label}
                                <PendingMark className="ml-auto size-1.5" />
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                );
              })}
              {isAdmin && (
                <li className="mt-2 border-t border-graphite-200 pt-2">
                  <Link href="/admin" prefetch={false} onClick={close} className={cx(focusRing, row, "text-graphite-700 hover:bg-graphite-100/60 hover:text-ink")}>
                    <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-full bg-cobalt-50 text-cobalt-500"><Icon name="shield" className="size-[1.0625rem]" /></span>Administração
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
