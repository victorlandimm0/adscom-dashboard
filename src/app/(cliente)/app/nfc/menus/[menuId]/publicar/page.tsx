import { googleReviewLabel } from "@/lib/nfc/google-review";
import { notFound } from "next/navigation";
import { getOrganizationContext } from "@/lib/organizations/context";
import { isOrganizationId } from "@/lib/organizations/selection";
import { createClient } from "@/lib/supabase/server";
import { completeList } from "@/lib/admin/complete-list";
import { newMenuIdempotencyKey } from "@/lib/nfc/menus";
import { impedimentText, previewMenu, publishImpediments, readDraftStatus, readMenuScope } from "@/lib/nfc/menu-editor";
import { effectiveLocationIdentity, hasEffectiveOverride, identityImpediments, identityImpedimentText, readMenuIdentity } from "@/lib/nfc/menu-identity-editor";
import { plateStatusLabel } from "@/lib/nfc/status";
import { publishMenuAction } from "../../actions";
import { NfcTabs } from "../../../tabs";
import { NfcSubmit } from "../../../submit-button";
import { PageHeader } from "@/components/ui/layout";
import { noticeClass } from "@/components/ui/status";
import { cardClass } from "@/components/ui/surface";

const card = `${cardClass} mt-6 p-6 sm:p-8`;
const messages: Record<string, string> = {
  changed: "Algo mudou desde a sua revisão (conteúdo do rascunho, foto e capa, identidade de unidades, versão publicada ou placas vinculadas). Nada foi publicado. Confira os dados atualizados abaixo.",
  "not-publishable": "O rascunho não atende às regras de publicação (por exemplo, falta a foto de perfil). Nada foi publicado. Ajuste o rascunho no editor.",
  blocked: "Há botões visíveis com destino bloqueado pela ADSCOM. Nada foi publicado. Oculte-os ou troque o endereço no editor.",
  "confirmation-required": "Marque a confirmação para publicar.",
  invalid: "Pedido inválido. Nada foi publicado. Revise novamente.",
  failed: "Não foi possível publicar agora. Nada foi publicado. Tente novamente.",
};
const themeLabel = (theme: string) => (theme === "DARK" ? "Escuro" : "Claro");
const revision = (value: unknown, min: number) => {
  const parsed = typeof value === "string" && /^[0-9]{1,16}$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(parsed) && parsed >= min ? parsed : null;
};

export default async function PublishMenuPage({ params, searchParams }: {
  params: Promise<{ menuId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { menuId } = await params;
  if (!isOrganizationId(menuId)) notFound();
  const { loadFailed, currentOrganization } = await getOrganizationContext();
  if (loadFailed || !currentOrganization) return <p className={noticeClass("info")}>Selecione uma empresa no cabeçalho para publicar menus.</p>;
  const supabase = await createClient();
  // Rascunho + revisoes (uma leitura) e alcance + placas (uma leitura). As revisoes EXIBIDAS sao as confirmadas.
  // M2.1: identidade (foto, capa e enquadramento) em leitura propria; a revisao EXIBIDA e a confirmada (PT409 se mudar).
  const [draftStatus, scope, identity] = [await readDraftStatus(supabase, menuId), await readMenuScope(supabase, menuId),
    await readMenuIdentity(supabase, menuId)];
  if (draftStatus.status === "FORBIDDEN" || scope.status === "FORBIDDEN" || identity.status === "FORBIDDEN") notFound();
  if (draftStatus.status === "ERROR" || scope.status === "ERROR" || identity.status === "ERROR") return <p role="alert" className={noticeClass("danger")}>Não foi possível carregar a revisão. Tente novamente.</p>;
  const { menu, draft } = draftStatus.value;
  if (menu.organizationId !== currentOrganization.id) notFound();
  const search = await searchParams;
  const status = typeof search.status === "string" && Object.hasOwn(messages, search.status) ? search.status : undefined;
  // Resultado incerto: reconfirmar com a MESMA chave e as MESMAS revisoes; se algo mudou, o banco recusa (PT409).
  const unknownBases = search.unknown === "1" && typeof search.key === "string" && /^menu-publish-[0-9a-f-]{36}$/.test(search.key)
    ? { key: search.key, d: revision(search.d, 1), p: revision(search.p, 0), s: revision(search.s, 0), i: revision(search.i, 1), l: revision(search.l, 0) } : null;
  const unknown = unknownBases && unknownBases.d !== null && unknownBases.p !== null && unknownBases.s !== null && unknownBases.i !== null
    && unknownBases.l !== null ? unknownBases : null;
  const bases = unknown ? { draft: unknown.d as number, publication: unknown.p as number, scope: unknown.s as number, identity: unknown.i as number,
    locations: unknown.l as number, key: unknown.key }
    : { draft: menu.draftRevision, publication: menu.publicationRevision, scope: scope.value.scopeRevision,
      identity: identity.value.identityRevision, locations: identity.value.locationIdentityRevision ?? 0, key: newMenuIdempotencyKey("publish") };
  // M2.2: unidades com identidade PROPRIA (substituicao efetiva) entram na publicacao com a identidade efetiva abaixo;
  // as demais unidades (e placas sem unidade) usam a identidade padrao desta mesma publicacao.
  const ownIdentityUnits = (identity.value.locations ?? []).filter(hasEffectiveOverride);
  const impediments = publishImpediments(draft);
  const identityIssues = identityImpediments(identity.value);
  const blocked = impediments.length + identityIssues.length > 0;
  const image = (assetId: string) => `/app/nfc/menus/${menuId}/identidade/${assetId}`;
  const visitorMenu = previewMenu(draft);
  // Versao publicada atual (imutavel) para comparacao.
  const current = menu.currentPublicationId ? await supabase.from("nfc_menu_publications")
    .select("display_name, description, theme, identity_revision, cover_asset_id, accent_color").eq("id", menu.currentPublicationId).maybeSingle() : null;
  const currentIdentity = !current?.data ? "—" : current.data.identity_revision === null ? "Sem foto (publicada antes da exigência)"
    : current.data.cover_asset_id ? "Com foto e capa" : "Com foto, sem capa";
  const currentButtons = menu.currentPublicationId ? await supabase.from("nfc_menu_publication_buttons")
    .select("position, button_type, title, visible").eq("publication_id", menu.currentPublicationId).eq("visible", true).order("position") : null;
  const locations = await completeList((from, to) => supabase.from("locations").select("id, name", { count: "exact" })
    .eq("organization_id", currentOrganization.id).order("name").order("id").range(from, to));
  const locationName = (id: string | null) => (id === null ? "Sem unidade" : locations.error ? "Unidade indisponível" : locations.data.find(l => l.id === id)?.name ?? "Unidade indisponível");
  const plates = scope.value.plates;
  const publicNow = plates.filter(p => p.activeAndUnblocked);

  return (
    <section aria-labelledby="page-title">
      <PageHeader eyebrow="Menu Digital" title="Revisar e publicar" back={{ href: `/app/nfc/menus/${menuId}`, label: "Voltar ao editor" }}
        description={<p data-testid="review-source">Esta revisão usa o rascunho <strong className="font-semibold text-ink">salvo</strong>. Alterações não salvas no editor não entram na publicação.</p>}>
        <NfcTabs active="menus" />
      </PageHeader>
      {status && <p role="alert" data-testid="publish-feedback" className={noticeClass("danger", "mt-6")}>{messages[status]}</p>}
      {unknown && <p role="alert" data-testid="publish-unknown" className={noticeClass("warning", "mt-6")}>
        Não foi possível confirmar se a publicação foi concluída. Confira o editor. Se ela não aconteceu, confirme novamente abaixo: a mesma operação é reaproveitada e nunca publica duas vezes. Se algo mudou desde a revisão, a confirmação será recusada.
      </p>}

      <section aria-labelledby="changes-title" className={card}>
        <h2 id="changes-title" className="font-display text-h3 font-semibold text-ink">O que será publicado</h2>
        <dl className="mt-5 grid gap-x-6 gap-y-3 border-t border-graphite-100 pt-5 text-aux sm:grid-cols-[10rem_minmax(0,1fr)_minmax(0,1fr)]">
          <dt className="hidden sm:block" />
          <dd className="hidden text-graphite-600 sm:block">Versão publicada hoje</dd>
          <dd className="hidden text-graphite-600 sm:block">Rascunho a publicar</dd>
          <dt className="text-graphite-600">Nome</dt><dd className="break-words"><span className="text-graphite-600 sm:hidden">Hoje: </span>{current?.data?.display_name ?? "—"}</dd><dd className="break-words font-medium" data-testid="review-name"><span className="text-graphite-600 sm:hidden">Após publicar: </span>{draft.displayName ?? "—"}</dd>
          <dt className="text-graphite-600">Descrição</dt><dd className="break-words"><span className="text-graphite-600 sm:hidden">Hoje: </span>{current?.data ? current.data.description ?? "Sem descrição" : "—"}</dd><dd className="break-words font-medium"><span className="text-graphite-600 sm:hidden">Após publicar: </span>{draft.description ?? "Sem descrição"}</dd>
          <dt className="text-graphite-600">Tema</dt><dd><span className="text-graphite-600 sm:hidden">Hoje: </span>{current?.data ? themeLabel(current.data.theme) : "—"}</dd><dd className="font-medium"><span className="text-graphite-600 sm:hidden">Após publicar: </span>{themeLabel(draft.theme)}</dd>
          <dt className="text-graphite-600">Cor do menu</dt>
          <dd><span className="text-graphite-600 sm:hidden">Hoje: </span>{current?.data ? <AccentLabel color={current.data.accent_color as string | null} /> : "—"}</dd>
          <dd className="font-medium" data-testid="review-accent"><span className="text-graphite-600 sm:hidden">Após publicar: </span><AccentLabel color={draft.accent?.color ?? null} /></dd>
          <dt className="text-graphite-600">Foto de perfil e capa</dt>
          <dd><span className="text-graphite-600 sm:hidden">Hoje: </span>{currentIdentity}</dd>
          <dd data-testid="review-identity"><span className="text-graphite-600 sm:hidden">Após publicar: </span>
            {identity.value.profile ? (
              <span className="flex flex-wrap items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element -- imagem privada do rascunho, rota autenticada */}
                <img src={image(identity.value.profile.assetId)} alt="Foto de perfil a publicar" className="size-12 rounded-full border border-graphite-200 object-cover" />
                {identity.value.cover && (
                  // eslint-disable-next-line @next/next/no-img-element -- imagem privada do rascunho, rota autenticada
                  <img src={image(identity.value.cover.assetId)} alt="Capa a publicar" className="h-12 w-36 rounded-field border border-graphite-200 object-cover" />
                )}
                <span className="font-medium">{identity.value.cover ? "Com foto e capa" : "Com foto, sem capa"}</span>
              </span>
            ) : <span className="font-medium">Sem foto</span>}
            <span className="mt-1 block text-graphite-600">Ainda não aparece na página pública: a exibição chega numa etapa seguinte.</span>
          </dd>
          <dt className="text-graphite-600">Identidade por unidade</dt>
          <dd className="sm:col-span-2" data-testid="review-units">
            {ownIdentityUnits.length === 0
              ? <span>Todas as unidades usam a foto e a capa padrão.</span>
              : <>
                <ul className="space-y-3">{ownIdentityUnits.map((unit) => {
                  const effective = effectiveLocationIdentity(identity.value, unit.locationId);
                  return (
                    <li key={unit.locationId} className="flex flex-wrap items-center gap-3" data-testid="review-unit">
                      {effective.profile && (
                        // eslint-disable-next-line @next/next/no-img-element -- imagem privada do rascunho, rota autenticada
                        <img src={image(effective.profile.assetId)} alt={`Foto de ${locationName(unit.locationId)}`} className="size-10 rounded-full border border-graphite-200 object-cover" />
                      )}
                      <span className="font-medium">{locationName(unit.locationId)}</span>
                      <span className="text-graphite-600">
                        Foto {effective.profileSource === "LOCATION" ? "própria" : "do padrão"} · Capa {effective.coverSource === "LOCATION" ? "própria"
                          : effective.coverSource === "HIDDEN" ? "oculta" : effective.coverSource === "MENU" ? "do padrão" : "ausente (padrão sem capa)"}
                      </span>
                    </li>);
                })}</ul>
                <p className="mt-2 text-graphite-600">As demais unidades e as placas sem unidade usam a foto e a capa padrão.</p>
              </>}
          </dd>
          <dt className="text-graphite-600">Botões visíveis</dt>
          <dd><span className="text-graphite-600 sm:hidden">Hoje: </span>{currentButtons?.data?.length ? <ol className="list-decimal pl-5">{currentButtons.data.map(b => <li key={b.position} className="break-words">{b.button_type === "GOOGLE_REVIEW" ? googleReviewLabel : b.title}</li>)}</ol> : "—"}</dd>
          <dd data-testid="review-buttons"><span className="text-graphite-600 sm:hidden">Após publicar: </span>{visitorMenu ? <ol className="list-decimal pl-5 font-medium">{visitorMenu.buttons.map((b, i) => <li key={i} className="break-words">{b.type === "GOOGLE_REVIEW" ? googleReviewLabel : b.title}</li>)}</ol> : "Nenhum botão utilizável"}</dd>
        </dl>
        {blocked && <div className={noticeClass("warning", "mt-5")} data-testid="review-impediments">
          <p className="font-medium">Ainda não é possível publicar:</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {identityIssues.map(issue => <li key={issue.code} data-testid="impediment-profile">{identityImpedimentText}</li>)}
            {impediments.map(issue => <li key={issue.code}>{impedimentText(issue)}</li>)}
          </ul>
        </div>}
      </section>

      <section aria-labelledby="scope-title" className={card} data-testid="review-scope">
        <h2 id="scope-title" className="font-display text-h3 font-semibold text-ink">Placas afetadas</h2>
        {plates.length === 0
          ? <p className="mt-3 text-aux text-graphite-600" data-testid="scope-empty">Nenhuma placa usa este menu. A publicação não muda nenhuma página pública agora.</p>
          : <>
            <p className="mt-3 text-aux text-graphite-700" data-testid="scope-summary">
              Impacto potencial: {plates.length === 1 ? "1 placa" : `${plates.length} placas`} passarão a usar esta versão.{" "}
              {visitorMenu ? `Disponível ao público logo após publicar: ${publicNow.length === 1 ? "1 placa" : `${publicNow.length} placas`} (ativas e sem bloqueio).`
                : "Nenhuma placa mostrará o menu ao público: não há botão utilizável."}
            </p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[34rem] text-left text-aux">
                <thead><tr className="border-b border-graphite-200 text-graphite-600">
                  <th scope="col" className="py-2 pr-3 font-medium">Placa</th><th scope="col" className="py-2 pr-3 font-medium">Unidade</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Estado</th><th scope="col" className="py-2 font-medium">Ao público após publicar</th>
                </tr></thead>
                <tbody>{plates.map(plate => (
                  <tr key={plate.plateId} className="border-b border-graphite-100" data-testid="scope-plate">
                    <td className="py-2 pr-3 font-code">{plate.publicCode}</td>
                    <td className="py-2 pr-3">{locationName(plate.locationId)}</td>
                    <td className="py-2 pr-3">{plateStatusLabel(plate.status)}{plate.plateBlocked ? " · bloqueada" : ""}</td>
                    <td className="py-2">{!visitorMenu ? "Não (sem botão utilizável)" : plate.plateBlocked ? "Não (placa bloqueada)"
                      : plate.status !== "ACTIVE" ? "Não (placa não ativa)" : "Sim"}</td>
                  </tr>))}</tbody>
              </table>
            </div>
          </>}
      </section>

      {!blocked && (
        <section aria-labelledby="confirm-title" className={card}>
          <h2 id="confirm-title" className="font-display text-h3 font-semibold text-ink">Confirmar publicação</h2>
          <p className="mt-2 text-aux text-graphite-600">A versão pública atual continua no ar até a confirmação. Se o rascunho, a foto e a capa, a identidade das unidades, a versão publicada ou as placas vinculadas mudarem antes, a publicação é recusada e você revisa de novo.</p>
          <form action={publishMenuAction} className="mt-4 space-y-4" data-testid="publish-form">
            <input type="hidden" name="menu_id" value={menuId} />
            <input type="hidden" name="base_draft_revision" value={bases.draft} />
            <input type="hidden" name="base_publication_revision" value={bases.publication} />
            <input type="hidden" name="base_scope_revision" value={bases.scope} />
            <input type="hidden" name="base_identity_revision" value={bases.identity} />
            <input type="hidden" name="base_location_identity_revision" value={bases.locations} />
            <input type="hidden" name="idempotency_key" value={bases.key} />
            <label className="flex cursor-pointer items-start gap-3 text-aux font-medium text-ink">
              <input type="checkbox" name="confirmation" value="confirm" required className="mt-0.5 size-5 shrink-0 accent-ink" />
              <span>Confirmo publicar esta versão{plates.length ? ` para ${plates.length === 1 ? "a placa listada" : `as ${plates.length} placas listadas`}` : ""}.</span>
            </label>
            <NfcSubmit pendingLabel="Publicando…">{unknown ? "Confirmar novamente" : "Publicar"}</NfcSubmit>
          </form>
        </section>
      )}
    </section>
  );
}

// Etapa 4: a cor confirmada entra na revisao (e e congelada na publicacao).
function AccentLabel({ color }: { color: string | null }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden="true" className="size-4 rounded-full border border-graphite-300" style={{ background: color ?? "#1558C9" }} />
      {color ?? "Padrão ADSCOM"}
    </span>
  );
}
