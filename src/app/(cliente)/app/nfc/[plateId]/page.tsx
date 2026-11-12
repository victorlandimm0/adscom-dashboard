import Link from "next/link";
import { notFound } from "next/navigation";
import { getOrganizationContext } from "@/lib/organizations/context";
import { isOrganizationId } from "@/lib/organizations/selection";
import { createClient } from "@/lib/supabase/server";
import { plateStatusLabel } from "@/lib/nfc/status";
import { canConfigurePlate, configurationMessages, isConfigurationStatus, parseReview } from "@/lib/nfc/plate-configuration-flow";
import { publishPlateDestination, reviewPlateDestination } from "../actions";
import { NfcSubmit } from "../submit-button";
import { menuNotPublicNote } from "@/lib/nfc/plate-configuration-view";

const publishedAt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
const card = "mt-6 rounded-xl border border-slate-200 bg-white p-6 sm:p-8";
const fieldClass = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-teal-700";

export default async function PlatePage({ params, searchParams }: {
  params: Promise<{ plateId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // A pagina valida sessao/contexto; o layout nao e a barreira de autorizacao.
  const { isAdmin, loadFailed, currentOrganization } = await getOrganizationContext();
  const { plateId } = await params;
  if (!isOrganizationId(plateId)) notFound();
  const search = await searchParams;
  if (loadFailed || !currentOrganization) {
    return <p className="text-slate-600">Selecione uma empresa no cabeçalho para ver as placas NFC.</p>;
  }
  const supabase = await createClient();
  // O filtro define o contexto; RLS reaplica vinculo/papel atual a cada consulta.
  const plateResult = await supabase.from("nfc_plates")
    .select("id, location_id, public_code, status, configuration_revision, current_configuration_id")
    .eq("id", plateId).eq("organization_id", currentOrganization.id).maybeSingle();
  if (plateResult.error) return <p role="alert" className="text-red-700">Não foi possível carregar a placa. Tente novamente.</p>;
  if (!plateResult.data) notFound();
  const plate = plateResult.data;
  const [currentResult, locationResult] = await Promise.all([
    plate.current_configuration_id
      ? supabase.from("nfc_plate_configurations").select("mode, destination_url, menu_id, revision, created_at").eq("id", plate.current_configuration_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    plate.location_id
      ? supabase.from("locations").select("name").eq("id", plate.location_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  const current = currentResult.data;
  // 08B: configuracao em MENU (somente leitura; nome do rascunho do menu, quando visivel pela RLS).
  const menuResult = current?.mode === "MENU" && current.menu_id
    ? await supabase.from("nfc_menus").select("display_name").eq("id", current.menu_id).maybeSingle()
    : null;
  const currentLabel = current?.mode === "MENU" ? `Menu Digital — ${menuResult?.data?.display_name ?? "sem nome"}` : current?.destination_url ?? null;
  const allowed = canConfigurePlate({ isAdmin, status: plate.status });
  const status = isConfigurationStatus(search.status) ? search.status : undefined;
  const review = allowed ? parseReview(search) : null;
  const staleReview = review !== null && review.baseRevision !== plate.configuration_revision;
  // Texto recusado na validacao volta ao campo para correcao (React escapa o valor).
  const typed = status === "invalid-destination" && typeof search.destination === "string" ? search.destination.slice(0, 2048) : undefined;

  return (
    <section aria-labelledby="page-title">
      <Link href="/app/nfc" prefetch={false} className="text-sm font-medium text-teal-800 hover:underline focus-visible:outline-2 focus-visible:outline-teal-700">← Voltar para as placas</Link>
      <p className="mt-6 text-xs font-semibold uppercase tracking-widest text-teal-800">NFC</p>
      <h1 id="page-title" className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">Placa NFC</h1>
      <p className="mt-2 break-all font-mono text-sm text-slate-700" data-testid="plate-code">{plate.public_code}</p>
      <p className="mt-1 text-sm text-slate-600">
        Estado: {plateStatusLabel(plate.status)} · {plate.location_id === null ? "Sem unidade" : `Unidade — ${locationResult.data?.name ?? "unidade indisponível"}`}
      </p>

      {status && (
        <p role={configurationMessages[status].success ? "status" : "alert"} data-testid="configuration-feedback"
          className={`mt-6 rounded-lg border bg-white p-4 text-sm ${configurationMessages[status].success ? "border-teal-200 text-teal-900" : "border-red-200 text-red-800"}`}>
          {configurationMessages[status].text}
        </p>
      )}

      <section aria-labelledby="current-title" className={card}>
        <h2 id="current-title" className="text-lg font-semibold text-slate-900">{current?.mode === "MENU" ? "Configuração publicada" : "Destino publicado"}</h2>
        {currentResult.error ? (
          <p role="alert" className="mt-3 text-sm text-red-700">Não foi possível carregar o destino publicado.</p>
        ) : current ? (
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-[10rem_minmax(0,1fr)]">
            <dt className="font-medium text-slate-600">Modo</dt><dd data-testid="current-mode">{current.mode === "MENU" ? "Menu Digital" : "URL direta"}</dd>
            <dt className="font-medium text-slate-600">{current.mode === "MENU" ? "Menu" : "Destino"}</dt>
            <dd className={current.mode === "MENU" ? "break-words" : "break-all font-mono"} data-testid="current-destination">{current.mode === "MENU" ? menuResult?.data?.display_name ?? "sem nome" : current.destination_url}</dd>
            <dt className="font-medium text-slate-600">Revisão</dt><dd data-testid="current-revision">{current.revision}</dd>
            <dt className="font-medium text-slate-600">Publicado em</dt><dd>{publishedAt.format(new Date(current.created_at))}</dd>
          </dl>
        ) : (
          <p className="mt-3 text-sm text-slate-600" data-testid="current-destination-empty">Nenhum destino publicado.</p>
        )}
        {current?.mode === "MENU" && (
          <p className="mt-4 max-w-2xl text-sm text-amber-900" data-testid="current-menu-note">{menuNotPublicNote}</p>
        )}
        {allowed && plate.status !== "ACTIVE" && (
          <p className="mt-4 max-w-2xl text-sm text-slate-600" data-testid="not-active-note">
            Publicar um destino não ativa a placa nem cria um endereço público. A placa continua no estado {plateStatusLabel(plate.status)} até a ativação pela equipe ADSCOM.
          </p>
        )}
      </section>

      {!allowed ? (
        <p className={`${card} text-sm text-slate-600`} data-testid="configuration-unavailable">
          A configuração desta placa fica disponível após a ativação pela equipe ADSCOM.
        </p>
      ) : review && !staleReview ? (
        <section aria-labelledby="review-title" className={card}>
          <h2 id="review-title" className="text-lg font-semibold text-slate-900">Revisar e publicar</h2>
          {review.unknown && (
            <p role="alert" className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900" data-testid="unknown-result">
              Não foi possível confirmar se esta publicação foi concluída. Confira o destino publicado acima. Se ele ainda não mudou, confirme novamente: a mesma operação é reaproveitada e nunca cria duas publicações.
            </p>
          )}
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-[10rem_minmax(0,1fr)]">
            <dt className="font-medium text-slate-600">Destino atual</dt><dd className="break-all font-mono">{currentLabel ?? "Nenhum"}</dd>
            <dt className="font-medium text-slate-600">Novo destino</dt><dd className="break-all font-mono font-semibold text-slate-900" data-testid="review-destination">{review.destinationUrl}</dd>
          </dl>
          <p className="mt-4 text-sm text-slate-600">Confira o novo destino. Nada é publicado até você confirmar.</p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <form action={publishPlateDestination}>
              <input type="hidden" name="plate_id" value={plate.id} />
              <input type="hidden" name="base_revision" value={review.baseRevision} />
              <input type="hidden" name="idempotency_key" value={review.idempotencyKey} />
              <input type="hidden" name="destination_url" value={review.destinationUrl} />
              <input type="hidden" name="confirmation" value="confirm" />
              <NfcSubmit pendingLabel="Publicando…">{review.unknown ? "Confirmar novamente" : "Confirmar publicação"}</NfcSubmit>
            </form>
            <Link href={`/app/nfc/${plate.id}`} prefetch={false} className="min-h-11 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-teal-700">Cancelar</Link>
          </div>
        </section>
      ) : (
        <section aria-labelledby="edit-title" className={card}>
          <h2 id="edit-title" className="text-lg font-semibold text-slate-900">{current ? "Alterar destino" : "Definir destino"}</h2>
          {staleReview && (
            <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-white p-4 text-sm text-red-800">
              A configuração mudou desde esta revisão. Informe o destino novamente.
            </p>
          )}
          <form action={reviewPlateDestination} className="mt-4 max-w-2xl">
            <input type="hidden" name="plate_id" value={plate.id} />
            <label htmlFor="destination_url" className="block text-sm font-medium text-slate-700">Novo destino HTTPS</label>
            <input id="destination_url" name="destination_url" type="url" inputMode="url" required maxLength={2048} autoComplete="off" spellCheck={false}
              defaultValue={typed ?? review?.destinationUrl ?? current?.destination_url ?? ""} aria-describedby="destination-help" className={fieldClass} />
            <p id="destination-help" className="mt-2 text-sm text-slate-600">
              Endereço completo com https://, domínio em letras minúsculas e a barra após o domínio, por exemplo https://www.exemplo.com.br/. Sem espaços, porta, credenciais ou #.
            </p>
            <div className="mt-4"><NfcSubmit pendingLabel="Validando…">Revisar antes de publicar</NfcSubmit></div>
          </form>
        </section>
      )}
    </section>
  );
}
