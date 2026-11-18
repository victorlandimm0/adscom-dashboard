// Estado da Visão geral (V11) a partir das leituras já autorizadas da empresa atual (RLS).
// Função pura: não consulta nada, não publica nada. Só resume contagens reais e escolhe
// UMA próxima ação que leva a uma tela existente (a publicação continua no fluxo de revisão).

export type OverviewMenu = { id: string; draftRevision: number; publishedDraftRevision: number | null };
export type OverviewPlate = { status: string; destination: "MENU" | "DIRECT" | "UNKNOWN" | null };

export type NextActionKind = "unavailable" | "create-menu" | "review-draft" | "review-changes"
  | "await-plates" | "await-activation" | "set-destination" | "all-set";

export type Overview = {
  menus: { total: number; neverPublished: number; pendingChanges: number; published: number } | null;
  plates: { total: number; active: number; prepared: number; inactive: number } | null;
  destinations: { menu: number; direct: number; none: number } | null;
  next: { kind: NextActionKind; title: string; text: string; cta: { label: string; href: string } };
};

const menusHref = "/app/nfc/menus";
const platesHref = "/app/nfc";

export function buildOverview({ menus, plates }: { menus: OverviewMenu[] | null; plates: OverviewPlate[] | null }): Overview {
  if (menus === null || plates === null) {
    return {
      menus: menus === null ? null : summarizeMenus(menus),
      plates: plates === null ? null : summarizePlates(plates),
      destinations: null,
      next: {
        kind: "unavailable",
        title: "Não foi possível carregar o estado do NFC.",
        text: "As informações da empresa não responderam agora. Atualize a página para tentar de novo.",
        cta: { label: "Tentar novamente", href: "/app" },
      },
    };
  }
  const menuSummary = summarizeMenus(menus);
  const plateSummary = summarizePlates(plates);
  const destinations = summarizeDestinations(plates);
  return { menus: menuSummary, plates: plateSummary, destinations, next: nextAction(menus, plateSummary, plates) };
}

function summarizeMenus(menus: OverviewMenu[]) {
  const neverPublished = menus.filter(menu => menu.publishedDraftRevision === null).length;
  const pendingChanges = menus.filter(menu => menu.publishedDraftRevision !== null && menu.publishedDraftRevision !== menu.draftRevision).length;
  return { total: menus.length, neverPublished, pendingChanges, published: menus.length - neverPublished };
}

function summarizePlates(plates: OverviewPlate[]) {
  const count = (status: string) => plates.filter(plate => plate.status === status).length;
  return { total: plates.length, active: count("ACTIVE"), prepared: count("PREPARED"), inactive: count("INACTIVE") };
}

// Destino desconhecido (leitura da configuração falhou) não vira número.
function summarizeDestinations(plates: OverviewPlate[]) {
  if (plates.some(plate => plate.destination === "UNKNOWN")) return null;
  const count = (destination: OverviewPlate["destination"]) => plates.filter(plate => plate.destination === destination).length;
  return { menu: count("MENU"), direct: count("DIRECT"), none: count(null) };
}

function nextAction(menus: OverviewMenu[], plates: NonNullable<Overview["plates"]>, plateList: OverviewPlate[]): Overview["next"] {
  if (menus.length === 0) return {
    kind: "create-menu",
    title: "Crie seu Menu Digital.",
    text: "Reúna os links do estabelecimento em uma página aberta pela placa NFC ou pelo QR Code.",
    cta: { label: "Ir para os menus", href: menusHref },
  };
  const draft = menus.find(menu => menu.publishedDraftRevision === null);
  if (draft) return {
    kind: "review-draft",
    title: "Seu Menu Digital está em rascunho.",
    text: "O público só vê a versão publicada. Revise os botões e publique quando estiver pronto.",
    cta: { label: "Revisar o menu", href: `${menusHref}/${draft.id}` },
  };
  const changed = menus.find(menu => menu.publishedDraftRevision !== menu.draftRevision);
  if (changed) return {
    kind: "review-changes",
    title: "Há alterações não publicadas no seu menu.",
    text: "O público continua vendo a versão anterior até você revisar e publicar as alterações.",
    cta: { label: "Revisar alterações", href: `${menusHref}/${changed.id}` },
  };
  if (plates.total === 0) return {
    kind: "await-plates",
    title: "Seu Menu Digital está publicado.",
    text: "A equipe ADSCOM cadastra e ativa as placas da sua empresa. Depois, elas abrem a versão publicada.",
    cta: { label: "Abrir menus", href: menusHref },
  };
  if (plates.active === 0) return {
    kind: "await-activation",
    title: "Suas placas aguardam ativação.",
    text: "A ativação é feita pela equipe ADSCOM. Depois dela, você escolhe o destino na página de cada placa.",
    cta: { label: "Ver placas", href: platesHref },
  };
  if (plateList.some(plate => plate.status === "ACTIVE" && plate.destination === null)) return {
    kind: "set-destination",
    title: "Há placas ativas sem destino publicado.",
    text: "Escolha na página da placa se ela abre o Menu Digital ou um link direto.",
    cta: { label: "Ver placas", href: platesHref },
  };
  return {
    kind: "all-set",
    title: "Suas placas e seu Menu Digital estão publicados.",
    text: "Para mudar os links, edite o menu e publique uma nova versão: as placas passam a abrir a versão nova.",
    cta: { label: "Abrir menus", href: menusHref },
  };
}
