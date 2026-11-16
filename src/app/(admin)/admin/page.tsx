import { requireAdmin } from "@/lib/admin/access";
import { ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icons";
import { PageHeader } from "@/components/ui/layout";

export default async function AdminPage() {
  await requireAdmin();
  return (
    <section aria-labelledby="page-title">
      <PageHeader eyebrow="Administração" title="Visão geral"
        description="Cadastre empresas e gerencie os vínculos de usuários Auth já existentes."
        actions={<ButtonLink href="/admin/empresas">Gerenciar empresas<Icon name="arrowRight" className="size-4" /></ButtonLink>} />
    </section>
  );
}
