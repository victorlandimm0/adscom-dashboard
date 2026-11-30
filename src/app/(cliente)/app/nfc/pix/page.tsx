import Link from "next/link";
import { getOrganizationContext } from "@/lib/organizations/context";
import { createClient } from "@/lib/supabase/server";
import { listLocationPix, type LocationPixSummary } from "@/lib/nfc/location-pix";
import { NfcTabs } from "../tabs";
import { EmptyState, PageHeader } from "@/components/ui/layout";
import { Badge, noticeClass, type BadgeTone } from "@/components/ui/status";
import { cardClass } from "@/components/ui/surface";

const states: Record<LocationPixSummary["state"], { label: string; tone: BadgeTone }> = {
  NONE: { label: "Não configurado", tone: "neutral" },
  DRAFT: { label: "Rascunho, não publicado", tone: "warning" },
  PUBLISHED: { label: "Publicado", tone: "success" },
  DISABLED: { label: "Desativado", tone: "neutral" },
};

export default async function PixPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { loadFailed, currentOrganization } = await getOrganizationContext();
  const search = await searchParams;
  return (
    <section aria-labelledby="page-title">
      <PageHeader title="NFC" description="Pix Inteligente por unidade: aparece na página pública das placas da unidade depois de publicado.">
        <NfcTabs active="pix" />
      </PageHeader>
      {search.status === "unavailable" && <p role="alert" className={noticeClass("danger", "mb-8")}>Unidade indisponível nesta empresa.</p>}
      {loadFailed || !currentOrganization
        ? <p className={noticeClass("info")}>Selecione uma empresa no cabeçalho para ver as unidades.</p>
        : <LocationList organizationId={currentOrganization.id} />}
    </section>
  );
}

async function LocationList({ organizationId }: { organizationId: string }) {
  const locations = await listLocationPix(await createClient(), organizationId);
  if (locations === "ERROR") return <p role="alert" className={noticeClass("danger")}>Não foi possível carregar as unidades. Tente novamente.</p>;
  if (!locations.length) {
    return <EmptyState icon="building" title="Nenhuma unidade cadastrada" testId="pix-empty">
      O Pix é configurado por unidade. Peça à ADSCOM o cadastro das unidades da empresa.
    </EmptyState>;
  }
  return (
    <ul className="grid gap-3" data-testid="pix-locations">
      {locations.map(location => (
        <li key={location.id} className={`${cardClass} flex flex-wrap items-center justify-between gap-3 p-5`}>
          <div className="min-w-0">
            <Link href={`/app/nfc/pix/${location.id}`} prefetch={false} className="font-display text-body font-semibold break-words text-ink hover:underline">
              {location.name}
            </Link>
            {location.pendingChanges && location.state !== "DRAFT" && (
              <p className="mt-1 font-body text-aux text-graphite-600">Alterações não publicadas.</p>
            )}
          </div>
          <Badge tone={states[location.state].tone}>{states[location.state].label}</Badge>
        </li>
      ))}
    </ul>
  );
}
