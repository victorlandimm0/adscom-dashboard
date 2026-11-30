import { Tabs } from "@/components/ui/layout";
import { spaces, type SpaceId } from "@/lib/dashboard/spaces";

// Abas das seções de um espaço (Ecossistema, Etapa 1), dentro da página, logo abaixo do cabeçalho.
// O NFC continua com as próprias abas (NfcTabs), que mostram as contagens reais de placas e menus.
export function SpaceTabs({ space, current }: { space: SpaceId; current: string }) {
  const { label, sections } = spaces.find(item => item.id === space)!;
  return (
    <div className="-mt-4 mb-10">
      <Tabs fill label={`Seções de ${label}`} items={sections.map(section => ({ href: section.href, label: section.label, active: section.href === current }))} />
    </div>
  );
}
