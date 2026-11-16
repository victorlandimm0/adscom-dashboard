import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { fieldClass, labelClass } from "@/components/ui/field";
import { noticeClass } from "@/components/ui/status";
import { cardClass } from "@/components/ui/surface";
import { requireAdmin } from "@/lib/admin/access";
import { createOrganization } from "../actions";
import { AdminFeedback } from "../feedback";

export default async function CompaniesPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { supabase } = await requireAdmin();
  const { status } = await searchParams;
  const companies = await supabase.from("organizations").select("id, name, created_at").order("name").order("id");
  return (
    <>
      <h1 className="mb-8 font-display text-[2rem] leading-tight font-bold tracking-[-0.035em] sm:text-h1">Empresas</h1>
      <AdminFeedback status={status} />
      <section aria-labelledby="new-company" className={`${cardClass} p-6`}>
        <h2 id="new-company" className="font-display text-h3 font-semibold">Nova empresa</h2>
        <form action={createOrganization} className="mt-4 flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1">
            <label htmlFor="company-name" className={labelClass}>Nome da empresa</label>
            <input id="company-name" name="name" required maxLength={160} className={`${fieldClass} mt-2`} />
          </div>
          <button type="submit" className={buttonClass()}>Cadastrar</button>
        </form>
      </section>
      <section aria-labelledby="companies-list" className="mt-14">
        <h2 id="companies-list" className="font-display text-h3 font-semibold">Empresas cadastradas</h2>
        {companies.error ? <p role="alert" className={noticeClass("danger", "mt-4")}>Não foi possível carregar as empresas. Tente novamente.</p> : companies.data.length === 0 ? <p className="mt-4 text-graphite-600">Nenhuma empresa cadastrada.</p> : (
          <ul className="mt-4 space-y-4">
            {companies.data.map((company) => (
              <li key={company.id} className={`${cardClass} p-6`}>
                <h3 className="font-display text-[1.0625rem] font-semibold break-words">{company.name}</h3>
                <p className="mt-2 break-all text-aux text-graphite-600">ID: {company.id}</p>
                <p className="mt-1 text-aux text-graphite-600">Criada em: <time dateTime={company.created_at}>{new Date(company.created_at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}</time></p>
                <Link prefetch={false} href={`/admin/empresas/${company.id}`} className={buttonClass({ variant: "secondary", size: "sm", className: "mt-4" })} aria-label={`Ver empresa ${company.name}`}>Ver empresa</Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
