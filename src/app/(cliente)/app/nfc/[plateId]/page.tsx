import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { getOrganizationContext } from "@/lib/organizations/context";
import { isOrganizationId } from "@/lib/organizations/selection";
import { createClient } from "@/lib/supabase/server";
import { completeList } from "@/lib/admin/complete-list";
import { plateStatusLabel } from "@/lib/nfc/status";
import { canConfigurePlate, configurationMessages, isConfigurationStatus, parseReview } from "@/lib/nfc/plate-configuration-flow";
import { isPlateMenuStatus, parseMenuReview, plateMenuMessages } from "@/lib/nfc/plate-menu-flow";
import { destinationErrorContext, initialDestinationMode, type DestinationMode } from "@/lib/nfc/plate-destination-mode";
import { confirmPlateMenu, publishPlateDestination, reviewPlateDestination, reviewPlateMenu } from "../actions";
import { NfcSubmit } from "../submit-button";
import { menuPublicNote } from "@/lib/nfc/plate-configuration-view";
import { buttonClass } from "@/components/ui/button";
import { cx, focusRing } from "@/components/ui/cx";
import { fieldClass, labelClass } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { PageHeader } from "@/components/ui/layout";
import { plateStatusTone } from "@/components/ui/nfc";
import { Badge, noticeClass } from "@/components/ui/status";
import { cardClass } from "@/components/ui/surface";

const publishedAt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
const card = cx(cardClass, "mt-8 p-6 sm:p-8");
const cancelClass = buttonClass({ variant: "secondary" });
const hint = "text-aux text-graphite-600";
const radioClass = "mt-0.5 size-5 shrink-0 accent-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-500";
// 08D.2: a placa em MENU acompanha a publicacao vigente; cada nova publicacao do menu chega a placa sem nova associacao.
const followsNote = "A placa passa a mostrar a versão publicada deste menu e acompanha as próximas publicações dele. Rascunhos não publicados nunca aparecem na placa.";

type MenuOption = { id: string; publicationName: string; unpublishedChanges: boolean };

export default async function PlatePage({ params, searchParams }: {
  params: Promise<{ plateId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // A pagina valida sessao/contexto; o layout nao e a barreira de autorizacao.
  const { isAdmin, loadFailed, currentOrganization } = await getOrganizationContext();
  const { plateId } = await params;
  if (!isOrganizationId(plateId)) notFound();
  const search = await searchParams;
  if (loadFailed || !currentOrganization) {
    return <p className={noticeClass("info")}>Selecione uma empresa no cabeçalho para ver as placas NFC.</p>;
  }
  const supabase = await createClient();
  // O filtro define o contexto; RLS reaplica vinculo/papel atual a cada consulta.
  const plateResult = await supabase.from("nfc_plates")
    .select("id, location_id, public_code, status, configuration_revision, current_configuration_id")
    .eq("id", plateId).eq("organization_id", currentOrganization.id).maybeSingle();
  if (plateResult.error) return <p role="alert" className={noticeClass("danger")}>Não foi possível carregar a placa. Tente novamente.</p>;
  if (!plateResult.data) notFound();
  const plate = plateResult.data;
  const allowed = canConfigurePlate({ isAdmin, status: plate.status });
  const [currentResult, locationResult, menuOptions] = await Promise.all([
    plate.current_configuration_id
      ? supabase.from("nfc_plate_configurations").select("mode, destination_url, menu_id, revision, created_at").eq("id", plate.current_configuration_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    plate.location_id
      ? supabase.from("locations").select("name").eq("id", plate.location_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    allowed ? loadPublishedMenus(supabase, currentOrganization.id) : Promise.resolve(undefined),
  ]);
  const current = currentResult.data;
  // Em MENU, o nome exibido e o da PUBLICACAO vigente (o que o visitante ve), nao o do rascunho.
  const currentMenuName = current?.mode === "MENU" && current.menu_id
    ? menuOptions?.find(option => option.id === current.menu_id)?.publicationName ?? await publicationName(supabase, current.menu_id)
    : null;
  // F4: ao voltar para DIRECT, o ultimo destino direto do historico e apenas SUGESTAO editavel (nunca restaurado sozinho).
  const lastDirect = allowed && current?.mode === "MENU"
    ? (await supabase.from("nfc_plate_configurations").select("destination_url").eq("plate_id", plate.id).eq("mode", "DIRECT")
      .order("revision", { ascending: false }).limit(1).maybeSingle()).data?.destination_url ?? null
    : null;
  const currentLabel = current?.mode === "MENU" ? `Menu Digital — ${currentMenuName ?? "sem nome"}` : current?.destination_url ?? null;
  const configurationStatus = isConfigurationStatus(search.status) ? search.status : undefined;
  const menuStatus = isPlateMenuStatus(search.status) ? search.status : undefined;
  const feedback = configurationStatus ? configurationMessages[configurationStatus] : menuStatus ? plateMenuMessages[menuStatus] : undefined;
  const review = allowed ? parseReview(search) : null;
  const staleReview = review !== null && review.baseRevision !== plate.configuration_revision;
  const menuReview = allowed && !review ? parseMenuReview(search) : null;
  // Resultado incerto (UNKNOWN) continua reconfirmavel mesmo com a placa ja em outra revisao: a chave ORIGINAL e reconhecida
  // pelo banco antes da revisao (replay, sem nova configuracao nem alcance); se a operacao nao foi gravada, a base vencida da PT409.
  const staleMenuReview = menuReview !== null && !menuReview.unknown && menuReview.baseRevision !== plate.configuration_revision;
  const unknownAfterChange = menuReview?.unknown === true && menuReview.baseRevision !== plate.configuration_revision;
  const reviewedMenu = menuReview ? menuOptions?.find(option => option.id === menuReview.menuId) : undefined;
  // Texto recusado na validacao volta ao campo para correcao (React escapa o valor).
  const invalidDestination = configurationStatus === "invalid-destination";
  const typed = invalidDestination && typeof search.destination === "string" ? search.destination.slice(0, 2048) : undefined;
  const suggestion = current?.mode === "MENU" && !typed && !review ? lastDirect : null;
  const pendingPublicEffect = plate.status === "ACTIVE"
    ? "A placa está ativa: a mudança vale para o próximo acesso à página pública."
    : `A placa está no estado ${plateStatusLabel(plate.status)}: nada fica público até a ativação pela equipe ADSCOM.`;
  // V12 inc. 2: painel aberto primeiro (só apresentação). Os dois formulários continuam no HTML.
  const initialMode: DestinationMode = initialDestinationMode({
    currentMode: current?.mode === "MENU" || current?.mode === "DIRECT" ? current.mode : null,
    errorContext: destinationErrorContext({
      directFailure: configurationStatus !== undefined && !configurationMessages[configurationStatus].success,
      menuFailure: menuStatus !== undefined && !plateMenuMessages[menuStatus].success,
      staleDirectReview: staleReview,
      staleMenuReview: staleMenuReview || (menuReview !== null && !reviewedMenu),
    }),
    hasPublishedMenus: (menuOptions?.length ?? 0) > 0,
  });
  const reviewing = (review && !staleReview) || (menuReview && !staleMenuReview && reviewedMenu);

  return (
    <section aria-labelledby="page-title">
      <PageHeader title={`Placa ${plate.public_code}`} back={{ href: "/app/nfc", label: "Voltar para as placas" }}
        titleClassName="font-code text-[1.375rem] leading-tight font-semibold tracking-[-0.01em] [overflow-wrap:anywhere] text-ink sm:text-[2rem]"
        description={
          <p className="flex flex-wrap items-center gap-x-4 gap-y-2 text-aux">
            <Badge tone={plateStatusTone(plate.status)}><span className="sr-only">Estado: </span>{plateStatusLabel(plate.status)}</Badge>
            <span className="inline-flex min-w-0 items-center gap-1.5 break-words">
              <Icon name="building" className="size-4 shrink-0 text-graphite-600" />
              {plate.location_id === null ? "Sem unidade" : `Unidade — ${locationResult.data?.name ?? "unidade indisponível"}`}
            </span>
          </p>
        } />

      {feedback && (
        <p role={feedback.success ? "status" : "alert"} data-testid="configuration-feedback" id="configuration-feedback"
          className={noticeClass(feedback.success ? "success" : "danger", "mt-8")}>
          {feedback.text}
        </p>
      )}

      {/* Cartão único: destino publicado e, abaixo, a escolha do próximo destino. */}
      <section aria-labelledby="current-title" className={cx(card, "group/destination")}>
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <h2 id="current-title" className="font-display text-h3 font-semibold text-ink">Destino da placa</h2>
            <p className={cx("mt-1.5", hint)}>O que abre quando alguém aproxima o celular da placa.</p>
          </div>
          {allowed && !reviewing && <ModeSwitch initialMode={initialMode} />}
        </div>

        <div className="mt-6 border-t border-graphite-100 pt-5">
          {currentResult.error ? (
            <p role="alert" className={noticeClass("danger")}>Não foi possível carregar o destino publicado.</p>
          ) : current ? (
            <dl className="grid gap-x-6 gap-y-2 text-aux sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-y-3">
              <dt className="text-graphite-600">Publicado agora</dt>
              <dd className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-ink">
                <span className="rounded-md bg-graphite-100 px-1.5 py-0.5 text-xs font-semibold text-graphite-700" data-testid="current-mode">{current.mode === "MENU" ? "Menu Digital" : "Link direto"}</span>
                <span className={current.mode === "MENU" ? "min-w-0 break-words" : "min-w-0 break-all font-code font-medium"} data-testid="current-destination">{current.mode === "MENU" ? currentMenuName ?? "sem nome" : current.destination_url}</span>
              </dd>
              <dt className="text-graphite-600">Desde</dt>
              <dd>{publishedAt.format(new Date(current.created_at))} <span className="text-graphite-600">(versão <span data-testid="current-revision">{current.revision}</span>)</span></dd>
            </dl>
          ) : (
            <dl className="grid gap-x-6 gap-y-2 text-aux sm:grid-cols-[9rem_minmax(0,1fr)]">
              <dt className="text-graphite-600">Publicado agora</dt>
              <dd className={cx("inline-flex items-center gap-1.5 font-semibold", plate.status === "ACTIVE" ? "text-warning-700" : "text-ink")} data-testid="current-destination-empty">
                {plate.status === "ACTIVE" && <Icon name="alert" className="size-4 shrink-0" />}Nenhum destino publicado.
              </dd>
            </dl>
          )}
          {current?.mode === "MENU" && (
            <p className={cx("mt-4 max-w-2xl", hint)} data-testid="current-menu-note">{menuPublicNote}</p>
          )}
          {allowed && plate.status !== "ACTIVE" && (
            <p className={cx("mt-4 max-w-2xl", hint)} data-testid="not-active-note">
              Publicar um destino não ativa a placa nem cria um endereço público. A placa continua no estado {plateStatusLabel(plate.status)} até a ativação pela equipe ADSCOM.
            </p>
          )}
        </div>

        {!allowed ? (
          <p className={cx(noticeClass("info", "mt-6"), "flex items-start gap-3")} data-testid="configuration-unavailable">
            <Icon name="info" className="mt-0.5 size-5 shrink-0" />
            <span>A configuração desta placa fica disponível após a ativação pela equipe ADSCOM.</span>
          </p>
        ) : reviewing ? null : (
          <div className="mt-6 border-t border-graphite-100 pt-6">
            {(staleReview || staleMenuReview || (menuReview && !reviewedMenu)) && (
              <p role="alert" className={noticeClass("danger", "mb-6")} data-testid="stale-review">
                {menuReview && !staleMenuReview ? "Este menu não está disponível para esta placa. Escolha outro menu publicado." : "A configuração mudou desde esta revisão. Revise novamente."}
              </p>
            )}
            {/* Painel de menu: oculto só quando "Link direto" está marcado (sem :has(), os dois aparecem). */}
            <section aria-labelledby="menu-title" data-testid="destination-panel-menu" className="group-has-[#destination-mode-direct:checked]/destination:hidden">
              <div data-testid="menu-mode">
                <h3 id="menu-title" className="font-display text-[1.125rem] font-semibold text-ink">{current?.mode === "MENU" ? "Trocar o Menu Digital" : "Usar um Menu Digital"}</h3>
                <p className={cx("mt-1.5 max-w-2xl", hint)}>{followsNote}</p>
                {plate.status !== "ACTIVE" && <p className={cx("mt-1.5 max-w-2xl", hint)} data-testid="menu-admin-note">Nada fica público até a ativação.</p>}
                {menuOptions === undefined ? (
                  <p role="alert" className={noticeClass("danger", "mt-4")}>Não foi possível carregar os menus publicados. Tente novamente.</p>
                ) : menuOptions.length === 0 ? (
                  <p className={cx("mt-4", hint)} data-testid="menu-options-empty">
                    Nenhum menu publicado. Crie e publique um menu em <Link href="/app/nfc/menus" prefetch={false} className={cx(focusRing, "rounded-sm font-semibold text-cobalt-500 underline-offset-4 hover:underline")}>Menus</Link>.
                  </p>
                ) : (
                  <form action={reviewPlateMenu} className="mt-5 max-w-2xl">
                    <input type="hidden" name="plate_id" value={plate.id} />
                    <fieldset>
                      <legend className={labelClass}>Escolha um menu publicado</legend>
                      <ul className="mt-3 space-y-2">
                        {menuOptions.map(option => {
                          const inUse = current?.mode === "MENU" && current.menu_id === option.id;
                          return (
                            <li key={option.id}>
                              <label className={cx("flex min-h-11 items-start gap-3 rounded-field border p-4 text-aux transition-colors duration-150",
                                inUse ? "border-graphite-200 bg-graphite-50 text-graphite-600" : "cursor-pointer border-graphite-200 bg-white hover:border-graphite-500 has-[:checked]:border-ink has-[:checked]:ring-1 has-[:checked]:ring-ink")}>
                                <input type="radio" name="menu_id" value={option.id} required disabled={inUse} data-testid="menu-option" className={radioClass} />
                                <span className="min-w-0">
                                  <span className="block break-words font-semibold text-ink">{option.publicationName}{inUse ? " (em uso nesta placa)" : ""}</span>
                                  {option.unpublishedChanges && <span className="mt-1 block text-graphite-600" data-testid="menu-option-draft">Rascunho com alterações não publicadas; a placa usa somente a versão publicada.</span>}
                                </span>
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                    </fieldset>
                    <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
                      <NfcSubmit pendingLabel="Abrindo revisão…">Revisar antes de usar</NfcSubmit>
                      <span className={hint}>Nada muda até você confirmar na próxima etapa.</span>
                    </div>
                  </form>
                )}
              </div>
            </section>
            {/* Painel de link direto: oculto só quando "Menu Digital" está marcado. */}
            <section aria-labelledby="edit-title" data-testid="destination-panel-direct" className="mt-10 group-has-[#destination-mode-menu:checked]/destination:hidden group-has-[#destination-mode-direct:checked]/destination:mt-0">
              <h3 id="edit-title" className="font-display text-[1.125rem] font-semibold text-ink">{current?.mode === "MENU" ? "Voltar para destino direto" : current ? "Alterar destino" : "Definir destino"}</h3>
              <form action={reviewPlateDestination} className="mt-5 max-w-2xl">
                <input type="hidden" name="plate_id" value={plate.id} />
                <label htmlFor="destination_url" className={labelClass}>Endereço do link</label>
                <input id="destination_url" name="destination_url" type="url" inputMode="url" required maxLength={2048} autoComplete="off" spellCheck={false}
                  defaultValue={typed ?? review?.destinationUrl ?? (current?.mode === "MENU" ? suggestion ?? "" : current?.destination_url ?? "")}
                  aria-invalid={invalidDestination ? true : undefined}
                  aria-describedby={invalidDestination ? "configuration-feedback destination-help" : "destination-help"}
                  className={cx(fieldClass, "mt-2 min-h-11 font-code")} />
                {suggestion && (
                  <p className={cx("mt-2", hint)} data-testid="direct-suggestion">Sugestão: último destino direto desta placa. Confira ou altere; nada é publicado até você revisar e confirmar.</p>
                )}
                <p id="destination-help" className={cx("mt-2", hint)}>
                  Endereço completo com https://, domínio em letras minúsculas e a barra após o domínio, por exemplo https://www.exemplo.com.br/. Sem espaços, porta, credenciais ou #.
                </p>
                <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
                  <NfcSubmit pendingLabel="Validando…">Revisar antes de publicar</NfcSubmit>
                  <span className={hint}>Nada é publicado até você confirmar.</span>
                </div>
              </form>
            </section>
          </div>
        )}
      </section>

      {review && !staleReview ? (
        <section aria-labelledby="review-title" className={card}>
          <h2 id="review-title" className="font-display text-h3 font-semibold text-ink">Revisar e publicar</h2>
          <p className={cx("mt-1.5", hint)}>Confira o novo destino. Nada é publicado até você confirmar.</p>
          {review.unknown && (
            <p role="alert" className={noticeClass("warning", "mt-5")} data-testid="unknown-result">
              Não foi possível confirmar se esta publicação foi concluída. Confira o destino publicado acima. Se ele ainda não mudou, confirme novamente: a mesma operação é reaproveitada e nunca cria duas publicações.
            </p>
          )}
          <Comparison
            before={<><dt className={hint}>Destino atual</dt><dd className="break-all font-code">{currentLabel ?? "Nenhum"}</dd></>}
            after={<><dt className={hint}>Novo destino</dt><dd className="break-all font-code font-semibold text-ink" data-testid="review-destination">{review.destinationUrl}</dd></>} />
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <form action={publishPlateDestination}>
              <input type="hidden" name="plate_id" value={plate.id} />
              <input type="hidden" name="base_revision" value={review.baseRevision} />
              <input type="hidden" name="idempotency_key" value={review.idempotencyKey} />
              <input type="hidden" name="destination_url" value={review.destinationUrl} />
              <input type="hidden" name="confirmation" value="confirm" />
              <NfcSubmit pendingLabel="Publicando…">{review.unknown ? "Confirmar novamente" : "Confirmar publicação"}</NfcSubmit>
            </form>
            <Link href={`/app/nfc/${plate.id}`} prefetch={false} className={cancelClass}>Cancelar</Link>
          </div>
        </section>
      ) : menuReview && !staleMenuReview && reviewedMenu ? (
        <section aria-labelledby="menu-review-title" className={card} data-testid="menu-review">
          <h2 id="menu-review-title" className="font-display text-h3 font-semibold text-ink">Revisar uso do Menu Digital</h2>
          <p className={cx("mt-1.5", hint)}>Confira antes de confirmar. Nada mudou ainda.</p>
          {menuReview.unknown && (
            <p role="alert" className={noticeClass("warning", "mt-5")} data-testid="menu-unknown-result">
              Não foi possível confirmar se esta alteração foi concluída. Confira a configuração publicada acima. Se ela ainda não mudou, confirme novamente: a mesma operação é reaproveitada e nunca cria duas alterações.
              {unknownAfterChange && <span className="mt-2 block" data-testid="menu-unknown-changed">A configuração da placa mudou desde esta revisão. Confirmar novamente só reconhece a operação original, se ela tiver sido concluída; caso contrário, nada é alterado e será preciso revisar de novo.</span>}
            </p>
          )}
          <Comparison
            before={<><dt className={hint}>Hoje</dt><dd className="break-all" data-testid="menu-review-current">{currentLabel ?? "Nenhum destino"}</dd></>}
            after={<><dt className={hint}>Após confirmar</dt><dd className="break-words font-semibold text-ink" data-testid="menu-review-target">Menu Digital — {reviewedMenu.publicationName}</dd></>} />
          <ul className="mt-5 max-w-2xl list-disc space-y-2 pl-5 marker:text-graphite-300 text-aux text-graphite-600">
            <li data-testid="menu-review-follows">{followsNote}</li>
            {reviewedMenu.unpublishedChanges && <li data-testid="menu-review-draft">Este menu tem alterações no rascunho que ainda não foram publicadas; elas só chegam à placa quando forem publicadas.</li>}
            {current?.mode === "MENU" && <li data-testid="menu-review-switch">O menu atual deixa de ser usado por esta placa; o conteúdo dele não é alterado.</li>}
            <li data-testid="menu-review-effect">{pendingPublicEffect}</li>
            {plate.status === "ACTIVE" && <li>Destinos indisponíveis por segurança são omitidos a cada acesso; se nenhum botão estiver disponível, a associação é recusada.</li>}
          </ul>
          <form action={confirmPlateMenu} className="mt-6">
            <input type="hidden" name="plate_id" value={plate.id} />
            <input type="hidden" name="menu_id" value={menuReview.menuId} />
            <input type="hidden" name="base_revision" value={menuReview.baseRevision} />
            <input type="hidden" name="idempotency_key" value={menuReview.idempotencyKey} />
            <label className="flex min-h-11 max-w-2xl cursor-pointer items-center gap-3 text-aux font-semibold text-ink">
              <input type="checkbox" name="confirmation" value="confirm" required data-testid="menu-confirmation" className={cx(radioClass, "mt-0")} />
              <span>Confirmo usar este menu nesta placa.</span>
            </label>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <NfcSubmit pendingLabel="Confirmando…">{menuReview.unknown ? "Confirmar novamente" : "Confirmar uso do menu"}</NfcSubmit>
              <Link href={`/app/nfc/${plate.id}`} prefetch={false} className={cancelClass}>Cancelar</Link>
            </div>
          </form>
        </section>
      ) : null}

      {isAdmin && (
        <aside aria-label="Equipe ADSCOM" data-testid="admin-plate-note"
          className="mt-8 flex flex-col gap-3 rounded-card border border-cobalt-100 bg-cobalt-50 px-6 py-4 text-aux text-ink sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-3">
            <Icon name="shield" className="mt-0.5 size-5 shrink-0 text-cobalt-500" />
            <span><span className="font-semibold">Equipe ADSCOM.</span> Ativação, reativação e bloqueios desta placa ficam na administração.</span>
          </p>
          <Link href={`/admin/empresas/${currentOrganization.id}`} prefetch={false}
            className={cx(focusRing, "group inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md font-semibold text-cobalt-700 hover:text-ink")}>
            Abrir na administração<Icon name="arrowRight" className="size-4 transition-transform duration-150 group-hover:translate-x-0.5" />
          </Link>
        </aside>
      )}
    </section>
  );
}

// Alternância "Menu Digital | Link direto": rádios nativos (setas trocam a opção; Tab entra e sai do grupo).
// Não envia nada: só mostra o painel escolhido via :has() no cartão. O estado inicial vem do servidor.
function ModeSwitch({ initialMode }: { initialMode: DestinationMode }) {
  const option = (mode: DestinationMode, label: string, icon: "menu" | "link") => (
    <label className={cx("relative inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full px-4 font-semibold text-graphite-600 transition-colors duration-150",
      "hover:text-ink has-[:checked]:bg-white has-[:checked]:text-ink has-[:checked]:shadow-card",
      "has-[:focus-visible]:outline-solid has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-cobalt-500")}>
      <input type="radio" name="destination-mode" value={mode} id={`destination-mode-${mode}`} defaultChecked={initialMode === mode} className="sr-only" />
      <Icon name={icon} className="size-4 shrink-0" />{label}
    </label>
  );
  return (
    <fieldset className="w-full shrink-0 lg:w-auto">
      <legend className="sr-only">Como a placa abre</legend>
      <div className="flex w-full gap-1 rounded-full border border-graphite-200 bg-graphite-50 p-1 text-aux lg:w-auto">
        {option("menu", "Menu Digital", "menu")}
        {option("direct", "Link direto", "link")}
      </div>
    </fieldset>
  );
}

function Comparison({ before, after }: { before: ReactNode; after: ReactNode }) {
  return (
    <div className="mt-6 grid items-center gap-3 text-aux md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
      <dl className="min-w-0 space-y-1.5 rounded-field border border-graphite-200 p-4">{before}</dl>
      <Icon name="arrowRight" className="mx-auto size-5 rotate-90 text-graphite-600 md:rotate-0" aria-hidden="true" />
      <dl className="min-w-0 space-y-1.5 rounded-field border-2 border-ink p-4">{after}</dl>
    </div>
  );
}

// Menus com publicacao vigente, pelo nome PUBLICADO; RLS restringe a empresa/papel atuais. undefined = falha de leitura.
async function loadPublishedMenus(supabase: Awaited<ReturnType<typeof createClient>>, organizationId: string): Promise<MenuOption[] | undefined> {
  const menus = await completeList((from, to) => supabase.from("nfc_menus")
    .select("id, draft_revision, current_publication_id", { count: "exact" })
    .eq("organization_id", organizationId).not("current_publication_id", "is", null).order("created_at").order("id").range(from, to));
  if (menus.error) return undefined;
  const options: MenuOption[] = [];
  for (let index = 0; index < menus.data.length; index += 100) {
    const slice = menus.data.slice(index, index + 100);
    const publications = await supabase.from("nfc_menu_publications").select("id, display_name, draft_revision")
      .eq("organization_id", organizationId).in("id", slice.map(menu => menu.current_publication_id as string));
    if (publications.error || !publications.data) return undefined;
    const byId = new Map(publications.data.map(publication => [publication.id, publication]));
    for (const menu of slice) {
      const publication = byId.get(menu.current_publication_id as string);
      if (publication) options.push({ id: menu.id, publicationName: publication.display_name, unpublishedChanges: publication.draft_revision !== menu.draft_revision });
    }
  }
  return options;
}

async function publicationName(supabase: Awaited<ReturnType<typeof createClient>>, menuId: string): Promise<string | null> {
  const menu = await supabase.from("nfc_menus").select("display_name, current_publication_id").eq("id", menuId).maybeSingle();
  if (!menu.data) return null;
  if (!menu.data.current_publication_id) return menu.data.display_name;
  const publication = await supabase.from("nfc_menu_publications").select("display_name").eq("id", menu.data.current_publication_id).maybeSingle();
  return publication.data?.display_name ?? menu.data.display_name;
}
