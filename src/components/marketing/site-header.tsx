"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { LogoMark } from "@/components/ui/brand";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icons";
import { QueroMinhaPlaca } from "@/components/marketing/cta";

// Navbar comercial (V8, Proposta 1 "linha editorial").
// - Altura fixa; ao rolar ganha só uma sombra sutil (sem salto de layout).
// - Seção atual com sublinhado azul fino (aria-current="location"); hover com sublinhado discreto.
// - CTA "Quero minha placa NFC" (componente compartilhado em cta.tsx).
// - Abaixo de 1280px, menu em <dialog> nativo (Esc fecha, foco volta ao botão); a página não rola atrás dele.
// Movimento só com transform/box-shadow; a regra global de prefers-reduced-motion zera as transições.

const sections = [
  { id: "ecossistema", label: "Ecossistema" },
  { id: "como-funciona", label: "Como funciona" },
  { id: "menu-digital", label: "Menu Digital" },
  { id: "duvidas", label: "Dúvidas" },
];

function SectionLink({ id, label, active, onNavigate, block = false }: { id: string; label: string; active: boolean; onNavigate?: () => void; block?: boolean }) {
  return (
    <a href={`#${id}`} onClick={onNavigate} aria-current={active ? "location" : undefined}
      className={cx(focusRing, "group relative flex items-center rounded-md text-aux font-semibold transition-colors duration-150",
        block ? "min-h-12 px-1 text-body" : "h-16 px-3",
        active ? "text-ink" : "text-graphite-600 hover:text-ink")}>
      {label}
      <span aria-hidden="true" className={cx("absolute h-0.5 origin-left rounded-full transition-transform duration-200 ease-out-soft",
        block ? "bottom-1.5 left-1 w-10" : "bottom-0 left-3 right-3",
        active ? "scale-x-100 bg-cobalt-500" : "scale-x-0 bg-graphite-500 group-hover:scale-x-100")} />
    </a>
  );
}

// Trava de rolagem do menu (V9): a página não rola atrás do diálogo. overflow:hidden no documento
// mantém a posição; o padding compensa a barra de rolagem que some, sem deslocar o layout.
// A liberação é síncrona ao fechar, para que um link de âncora role a página normalmente.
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

export function SiteHeader({ panel }: { panel: { href: string; label: string } }) {
  const [scrolled, setScrolled] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Seção ativa: a que cruza a faixa logo abaixo da navbar.
  useEffect(() => {
    const targets = sections.map(section => document.getElementById(section.id)).filter((el): el is HTMLElement => el !== null);
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) setActive(entry.target.id);
    }, { rootMargin: "-30% 0px -60% 0px" });
    targets.forEach(target => observer.observe(target));
    const onTop = () => { if (window.scrollY < 200) setActive(null); };
    window.addEventListener("scroll", onTop, { passive: true });
    return () => { observer.disconnect(); window.removeEventListener("scroll", onTop); };
  }, []);

  useEffect(() => unlockScroll, []);

  const openMenu = () => { lockScroll(); dialogRef.current?.showModal(); setMenuOpen(true); };
  const closeMenu = () => { unlockScroll(); dialogRef.current?.close(); };

  return (
    <header className={cx("sticky top-0 z-30 border-b border-graphite-200 bg-white transition-shadow duration-200",
      scrolled && "shadow-[0_10px_30px_-18px_rgb(3_4_7/0.35)]")}>
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:gap-6 sm:px-6 lg:px-8">
        <Link href="/" aria-label="ADSCOM NFC — início" className={cx(focusRing, "flex min-h-11 min-w-11 shrink-0 items-center gap-2.5 rounded-md")}>
          <LogoMark size={34} />
          <span className="hidden font-display text-lg font-extrabold tracking-[-0.02em] text-ink min-[400px]:inline">ADSCOM</span>
        </Link>

        <nav aria-label="Seções da página" className="hidden xl:block">
          <ul className="flex">
            {sections.map(section => <li key={section.id}><SectionLink {...section} active={active === section.id} /></li>)}
          </ul>
        </nav>

        <div className="ml-auto flex items-center gap-1 sm:gap-3">
          <Link href={panel.href} prefetch={false}
            className={cx(focusRing, "group relative hidden min-h-11 items-center gap-1.5 rounded-md px-3 text-aux font-semibold whitespace-nowrap text-ink sm:inline-flex")}>
            {panel.label}
            <span aria-hidden="true" className="absolute bottom-2 left-3 right-3 h-px origin-left scale-x-0 bg-ink transition-transform duration-200 ease-out-soft group-hover:scale-x-100" />
          </Link>
          <QueroMinhaPlaca />
          <button type="button" onClick={openMenu} aria-haspopup="dialog" aria-expanded={menuOpen} aria-controls="menu-secoes"
            className={cx(focusRing, "inline-flex size-11 items-center justify-center rounded-full text-ink hover:bg-graphite-100 xl:hidden")}>
            <Icon name="bars" className="size-5" />
            <span className="sr-only">Abrir menu</span>
          </button>
        </div>
      </div>

      <dialog id="menu-secoes" ref={dialogRef} aria-label="Menu" onClose={() => { unlockScroll(); setMenuOpen(false); }}
        onClick={event => { if (event.target === dialogRef.current) closeMenu(); }}
        className="fixed inset-x-0 top-0 m-0 h-auto max-h-dvh w-full max-w-none overflow-y-auto overscroll-contain bg-transparent p-0 backdrop:bg-ink/40">
        <div className="bg-white px-4 pb-6 shadow-overlay sm:px-6">
          <div className="flex h-16 items-center justify-between">
            <span className="flex items-center gap-2.5"><LogoMark size={34} /><span className="font-display text-lg font-extrabold tracking-[-0.02em] text-ink">ADSCOM</span></span>
            <button type="button" onClick={closeMenu} className={cx(focusRing, "inline-flex size-11 items-center justify-center rounded-full text-ink hover:bg-graphite-100")}>
              <Icon name="close" className="size-5" />
              <span className="sr-only">Fechar menu</span>
            </button>
          </div>
          <nav aria-label="Seções da página (menu)" className="border-t border-graphite-200 pt-2">
            <ul>
              {sections.map(section => (
                <li key={section.id} className="border-b border-graphite-100">
                  <SectionLink {...section} active={active === section.id} onNavigate={closeMenu} block />
                </li>
              ))}
            </ul>
          </nav>
          <div className="mt-6 flex flex-col gap-3">
            <QueroMinhaPlaca className="justify-center" onClick={closeMenu} />
            <Link href={panel.href} prefetch={false} onClick={closeMenu}
              className={cx(focusRing, "inline-flex min-h-11 items-center justify-center rounded-full border border-graphite-300 px-5 text-aux font-semibold text-ink hover:border-ink")}>
              {panel.label}
            </Link>
          </div>
        </div>
      </dialog>
    </header>
  );
}
