import Link from "next/link";
import { redirect } from "next/navigation";
import { Icon } from "@/components/ui/icons";
import { createClient } from "@/lib/supabase/server";
import { Logo, Steps } from "@/components/ui/brand";
import { panelClass } from "@/components/ui/surface";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (!error && user) redirect("/app");

  return (
    <main className="grid min-h-svh bg-paper font-body text-ink lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Link href="/" aria-label="ADSCOM NFC — página inicial" className="rounded-md outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-500"><Logo size={36} /></Link>
          <Link href="/" className="inline-flex min-h-11 items-center gap-1.5 rounded-md text-aux font-semibold text-graphite-600 outline-none hover:text-ink focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-500">
            <Icon name="arrowLeft" className="size-4" />Conheça o ADSCOM NFC
          </Link>
        </div>
        <section aria-labelledby="login-title" className="mx-auto my-auto w-full max-w-sm py-16">
          <h1 id="login-title" className="font-display text-[2rem] leading-[1.08] font-bold tracking-[-0.035em]">Acesse sua conta</h1>
          <p className="mt-3 text-body text-graphite-600">Entre com seu e-mail e senha.</p>
          <LoginForm />
          <p className="mt-8 text-aux text-graphite-600">O acesso é liberado pela equipe ADSCOM.</p>
        </section>
      </div>
      <aside aria-hidden="true" className="hidden p-4 lg:block">
        <div className={`${panelClass} relative flex h-full flex-col justify-end overflow-hidden p-14`}>
          <Steps className="absolute top-16 right-14 h-56 w-72 text-cobalt-500" />
          <p className="relative max-w-md font-display text-[2.5rem] leading-[1.05] font-bold tracking-[-0.035em]">Presença digital que evolui com o seu negócio.</p>
          <p className="relative mt-5 max-w-sm text-body text-graphite-300">Placas NFC, Menu Digital e o painel da sua empresa em um só lugar.</p>
        </div>
      </aside>
    </main>
  );
}
