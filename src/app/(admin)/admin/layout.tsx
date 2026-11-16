import Link from "next/link";
import { requireAdmin } from "@/lib/admin/access";
import { logout } from "@/app/(cliente)/app/actions";
import { Logo } from "@/components/ui/brand";
import { buttonClass } from "@/components/ui/button";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icons";
import { AdminNavigation } from "./admin-navigation";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { user } = await requireAdmin();
  return (
    <div className="min-h-svh bg-paper font-body text-ink">
      <a href="#admin-content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-field focus:bg-white focus:px-4 focus:py-3 focus:font-semibold">Pular para o conteúdo</a>
      <header className="sticky top-0 z-30 border-b border-graphite-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-8 px-4 sm:flex-nowrap sm:px-6 lg:px-8">
          <Link href="/admin" prefetch={false} aria-label="ADSCOM Admin" className={cx(focusRing, "flex h-16 shrink-0 items-center gap-3 rounded-md")}>
            <Logo size={34} />
            <span className="rounded-full bg-ink px-2.5 py-0.5 text-[0.6875rem] font-semibold tracking-wide text-paper">Admin</span>
          </Link>
          <div className="order-last w-full border-t border-graphite-100 sm:order-none sm:w-auto sm:flex-1 sm:border-t-0"><AdminNavigation /></div>
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden max-w-56 truncate text-aux text-graphite-600 lg:block">{user.email}</span>
            <span className="hidden md:block"><Link prefetch={false} href="/app" className={buttonClass({ variant: "secondary", size: "sm" })}>Voltar ao Dashboard</Link></span>
            <form action={logout}>
              <button type="submit" className={cx(focusRing, "flex min-h-10 items-center gap-2 rounded-full px-3 text-aux font-semibold text-graphite-600 hover:bg-graphite-100 hover:text-ink")}><Icon name="logout" className="size-4" />Sair</button>
            </form>
          </div>
        </div>
      </header>
      <main id="admin-content" tabIndex={-1} className="mx-auto max-w-7xl px-4 pt-10 pb-20 focus:outline-none sm:px-6 lg:px-8">{children}</main>
    </div>
  );
}
