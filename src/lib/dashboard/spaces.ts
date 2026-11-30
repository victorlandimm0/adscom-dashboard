import type { IconName } from "@/components/ui/icons";

// Espaços do Dashboard (Etapa 1 do ecossistema, 27/11/2026). A barra superior mostra um link por espaço;
// as seções de cada espaço aparecem como abas dentro das páginas (componente Tabs) e no menu do celular.
// "soon": produto ainda não disponível; a página explica o que virá, sem simular funcionamento.
export type SpaceId = "overview" | "intelligence" | "nfc" | "agent" | "solutions";
export type Space = { id: SpaceId; label: string; href: string; icon: IconName; soon?: boolean; sections: { href: string; label: string }[] };

export const spaces: Space[] = [
  { id: "overview", label: "Visão geral", href: "/app", icon: "overview", sections: [] },
  { id: "intelligence", label: "Inteligência", href: "/app/presenca", icon: "reports", sections: [
    { href: "/app/presenca", label: "Presença" },
    { href: "/app/avaliacoes", label: "Avaliações" },
    { href: "/app/relatorios", label: "Relatórios" },
  ] },
  { id: "nfc", label: "NFC", href: "/app/nfc", icon: "nfc", sections: [
    { href: "/app/nfc", label: "Placas" },
    { href: "/app/nfc/menus", label: "Menus" },
    { href: "/app/nfc/pix", label: "Pix" },
    { href: "/app/nfc/wifi", label: "Wi-Fi" },
    { href: "/app/nfc/metricas", label: "Métricas" },
    { href: "/app/nfc/loja", label: "Loja" },
  ] },
  { id: "agent", label: "Agent", href: "/app/agent", icon: "agent", soon: true, sections: [] },
  { id: "solutions", label: "Solutions", href: "/app/solutions", icon: "solutions", soon: true, sections: [] },
];

const within = (pathname: string, href: string) => pathname === href || (href !== "/app" && pathname.startsWith(`${href}/`));

export function activeSpace(pathname: string): SpaceId | null {
  return spaces.find(space => within(pathname, space.href) || space.sections.some(section => within(pathname, section.href)))?.id ?? null;
}

// Seção ativa dentro do espaço: a mais específica (ex.: /app/nfc/menus/x acende Menus, não Placas).
export function activeSection(pathname: string, space: Space): string | null {
  return space.sections.filter(section => within(pathname, section.href)).sort((a, b) => b.href.length - a.href.length)[0]?.href ?? null;
}
