"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx, focusRing } from "@/components/ui/cx";

const links = [{ href: "/admin", label: "Visão geral" }, { href: "/admin/empresas", label: "Empresas" }];

export function AdminNavigation() {
  const pathname = usePathname();
  return (
    <nav aria-label="Administração">
      <ul className="flex gap-1">
        {links.map(({ href, label }) => {
          const active = pathname === href || (href !== "/admin" && pathname.startsWith(`${href}/`));
          return (
            <li key={href}>
              <Link prefetch={false} href={href} aria-current={pathname === href ? "page" : active ? "true" : undefined}
                className={cx(focusRing, "relative flex h-12 items-center rounded-md px-3 text-aux font-semibold whitespace-nowrap transition-colors duration-150 sm:h-16",
                  "after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full",
                  active ? "text-ink after:bg-cobalt-500" : "text-graphite-600 hover:text-ink")}>
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
