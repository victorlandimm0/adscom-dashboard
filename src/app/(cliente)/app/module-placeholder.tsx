import { getOrganizationContext } from "@/lib/organizations/context";
import { ButtonLink } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icons";
import { EmptyState, PageHeader } from "@/components/ui/layout";
import { Badge } from "@/components/ui/status";
import type { SpaceId } from "@/lib/dashboard/spaces";
import { SpaceTabs } from "./space-tabs";

export async function ModulePlaceholder({ title, description, icon = "overview", space }: { title: string; description: string; icon?: IconName; space?: { id: SpaceId; current: string } }) {
  // A página também valida sessão/contexto; o layout não é a barreira de autorização.
  await getOrganizationContext();
  return (
    <section aria-labelledby="page-title">
      <PageHeader title={title} actions={<Badge tone="neutral">Em breve</Badge>} />
      {space && <SpaceTabs space={space.id} current={space.current} />}
      <EmptyState icon={icon} title="Em breve"
        action={<ButtonLink href="/app/nfc" variant="secondary"><Icon name="nfc" className="size-4" />Ir para NFC</ButtonLink>}>
        <p>{description}</p>
        <p className="mt-1 text-aux text-graphite-600">Ainda não há dados para exibir aqui. Nenhuma informação é estimada ou simulada.</p>
      </EmptyState>
    </section>
  );
}
