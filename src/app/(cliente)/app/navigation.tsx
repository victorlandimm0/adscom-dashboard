"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon, type IconName } from "@/components/ui/icons";

const links: { href: string; label: string; icon: IconName }[] = [
  { href: "/app", label: "Visão geral", icon: "overview" },
  { href: "/app/presenca", label: "Presença", icon: "presence" },
  { href: "/app/avaliacoes", label: "Avaliações", icon: "star" },
  { href: "/app/nfc", label: "NFC", icon: "nfc" },
  { href: "/app/relatorios", label: "Relatórios", icon: "reports" },
  { href: "/app/configuracoes", label: "Configurações", icon: "settings" },
];

// A seção continua destacada nas subpáginas (ex.: /app/nfc/menus mantém NFC ativo).
const inSection = (pathname: string, href: string) => pathname === href || (href !== "/app" && pathname.startsWith(`${href}/`));

export function DashboardNavigation() {
  const pathname = usePathname();
  const navRef = useRef<HTMLElement>(null);
  // Em telas estreitas a lista rola na horizontal: mantém a seção ativa visível.
  useEffect(() => {
    const nav = navRef.current;
    const active = nav?.querySelector<HTMLElement>("[aria-current]");
    if (nav && active && nav.scrollWidth > nav.clientWidth) {
      nav.scrollLeft = active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2;
    }
  }, [pathname]);
  return (
    <nav ref={navRef} aria-label="Navegação principal" className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8 xl:mx-0 xl:px-0">
      <ul className="flex w-max gap-1 xl:w-auto">
        {links.map(({ href, label, icon }) => {
          const active = inSection(pathname, href);
          return (
            <li key={href}>
              <Link href={href} prefetch={false} aria-current={pathname === href ? "page" : active ? "true" : undefined}
                className={cx(focusRing,
                  "relative flex h-12 items-center gap-2 rounded-md px-3 font-body text-aux font-semibold whitespace-nowrap transition-colors duration-150 xl:h-16",
                  "after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:transition-colors after:duration-150",
                  active ? "text-ink after:bg-cobalt-500" : "text-graphite-600 after:bg-transparent hover:text-ink hover:after:bg-graphite-200")}>
                <Icon name={icon} className={cx("size-[1.0625rem]", active ? "text-cobalt-500" : "text-graphite-500")} />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
