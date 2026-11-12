import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin/access";
import { isOrganizationId } from "@/lib/organizations/selection";
import { selectOrganization } from "@/app/(cliente)/app/actions";
import { createLocation, renameLocation, linkMember, removeMember } from "../../actions";
import { AdminFeedback } from "../../feedback";
import { LocationSubmit } from "../../location-submit";
import { createDigitalChannel, updateDigitalChannel, createNfcPlate, reviewPlateActivation, confirmPlateActivation, blockPlateAction, unblockPlateAction, discardPendingBlock, blockDestinationAction, unblockDestinationAction } from "../../actions";
import { cookies } from "next/headers";
import { type PendingBlock, type PendingDestinationBlock } from "@/lib/nfc/plate-blocks-flow";
import { currentPendingBlock, pendingBlockCookie } from "@/lib/nfc/pending-block-cookie";
import { newBlockKey, newDestinationBlockKey, newDestinationUnblockKey, newUnblockKey } from "@/lib/nfc/plate-blocks";
import { NfcSubmit } from "@/app/(cliente)/app/nfc/submit-button";
import { parseActivationReview } from "@/lib/nfc/plate-lifecycle-flow";
import { plateStatusLabel } from "@/lib/nfc/status";
import { channelLabels } from "@/lib/admin/validation";
import { completeList } from "@/lib/admin/complete-list";
import { describeConfiguration, loadCurrentConfigurations, loadMenuPublicDestinations } from "@/lib/nfc/plate-configuration-view";

export default async function CompanyPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { supabase, user } = await requireAdmin();
  const { id } = await params;
  if (!isOrganizationId(id)) notFound();
  const search = await searchParams;
  const status = typeof search.status === "string" ? search.status : undefined;
  const review = parseActivationReview(search);
  // Pedido de bloqueio com resultado UNKNOWN (cookie HttpOnly cifrado): somente do PROPRIO ADMIN
  // (requireAdmin acima ja confirmou o papel atual), autentico e dentro da validade. O proxy apaga
  // cookies invalidos; aqui eles apenas sao ignorados. Nao concede autorizacao: o banco decide.
  const pending = currentPendingBlock((await cookies()).get(pendingBlockCookie)?.value, user.id);
  const result = await supabase.from("organizations").select("id, name, created_at").eq("id", id).maybeSingle();
  if (result.error) return <p role="alert">Não foi possível carregar a empresa. Tente novamente.</p>;
  if (!result.data) notFound();
  const company = result.data;
  const members = await supabase.from("organization_members").select("user_id, role, created_at")
    .eq("organization_id", company.id).order("created_at").order("user_id");
  const locations = await completeList((from, to) => supabase.from("locations").select("id, name", { count: "exact" })
    .eq("organization_id", company.id).order("name").order("id").range(from, to));
  const channels = await completeList((from, to) => supabase.from("digital_channels")
    .select("id, type, location_id, url", { count: "exact" })
    .eq("organization_id", company.id).order("created_at").order("id").range(from, to));
  const plates = await completeList((from, to) => supabase.from("nfc_plates")
    .select("id, location_id, public_code, status, created_at, configuration_revision, current_configuration_id", { count: "exact" })
    .eq("organization_id", company.id).order("created_at").order("id").range(from, to));
  // Configuracao vigente de cada placa (somente a revisao apontada pela placa), em lotes: DIRECT ou MENU (08B).
  const currentIds = plates.error ? [] : plates.data.flatMap(plate => plate.current_configuration_id ? [plate.current_configuration_id] : []);
  const configurations = await loadCurrentConfigurations(supabase, company.id, currentIds);
  const destinationsFailed = configurations === undefined;
  // Somente destinos DIRECT entram nas regras de bloqueio de destino e impacto (MENU: 08C).
  const destinations = new Map<string, string>();
  for (const [id, view] of configurations ?? []) if (view.mode === "DIRECT") destinations.set(id, view.destinationUrl);
  // C9: destinos dos botoes VISIVEIS da publicacao VIGENTE dos menus usados (impacto atual dos bloqueios).
  const menuIds = [...new Set([...(configurations?.values() ?? [])].flatMap(view => view.mode === "MENU" ? [view.menuId] : []))];
  const menuDestinations = await loadMenuPublicDestinations(supabase, company.id, menuIds);
  // Bloqueio de seguranca vigente por placa (leitura somente para ADMIN, via RLS).
  const blocks = await completeList((from, to) => supabase.from("nfc_security_blocks")
    .select("id, plate_id, applied_reason, applied_at, applied_by", { count: "exact" })
    .eq("organization_id", company.id).eq("target_type", "PLATE").is("released_at", null).order("applied_at").order("id").range(from, to));
  const openBlocks = new Map((blocks.error ? [] : blocks.data).map(block => [block.plate_id, block]));
  const companyPending = pending?.organizationId === company.id ? pending : null;
  const platePending: PendingBlock | null = companyPending && !("target" in companyPending) ? companyPending : null;
  const destinationPending: PendingDestinationBlock | null = companyPending && "target" in companyPending ? companyPending : null;
  // Bloqueios de DESTINO (incremento 6): abertos e os 20 encerramentos mais recentes (somente ADMIN, via RLS).
  const openDestinationBlocks = await completeList((from, to) => supabase.from("nfc_security_blocks")
    .select("id, destination_url, applied_reason, applied_at, applied_by, affected_plates_at_apply", { count: "exact" })
    .eq("organization_id", company.id).eq("target_type", "DESTINATION").is("released_at", null)
    .order("applied_at").order("id").range(from, to));
  const releasedDestinationBlocks = await supabase.from("nfc_security_blocks")
    .select("id, destination_url, applied_reason, applied_at, applied_by, affected_plates_at_apply, released_reason, released_at, released_by")
    .eq("organization_id", company.id).eq("target_type", "DESTINATION").not("released_at", "is", null)
    .order("released_at", { ascending: false }).order("id").limit(20);
  const blockedDestinations = new Set((openDestinationBlocks.error ? [] : openDestinationBlocks.data).map(block => block.destination_url));
  const destinationBlocksFailed = Boolean(openDestinationBlocks.error) || destinationsFailed || menuDestinations === undefined;
  const currentDestinationOf = (plate: { current_configuration_id: string | null }) =>
    plate.current_configuration_id ? destinations.get(plate.current_configuration_id) : undefined;
  // Uma vez por placa: DIRECT com esta URL ou MENU cuja publicacao vigente tem botao visivel com esta URL (todos os estados).
  const platesUsing = (url: string) => plates.error ? [] : plates.data.filter(plate => {
    const view = plate.current_configuration_id ? configurations?.get(plate.current_configuration_id) : undefined;
    if (view?.mode === "MENU") return menuDestinations?.get(view.menuId)?.has(url) ?? false;
    return currentDestinationOf(plate) === url;
  });
  const locationOptions = <><option value="">Institucional — nenhuma unidade</option>{locations.data.map(location =>
    <option key={location.id} value={location.id}>{location.name}</option>)}</>;
  return (
    <>
      <Link href="/admin/empresas" className="text-sm font-medium text-teal-800 underline">Voltar às empresas</Link>
      <h1 className="mt-4 mb-6 break-words text-3xl font-semibold">{company.name}</h1>
      <AdminFeedback status={status} />
      <dl className="space-y-2 rounded-xl border border-slate-200 bg-white p-6 text-sm">
        <div><dt className="font-medium">Identificador</dt><dd className="break-all text-slate-600">{company.id}</dd></div>
        <div><dt className="font-medium">Data de criação</dt><dd className="text-slate-600"><time dateTime={company.created_at}>{new Date(company.created_at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}</time></dd></div>
      </dl>
      <form action={selectOrganization} className="mt-4">
        <input type="hidden" name="organization_id" value={company.id} />
        <button type="submit" className="rounded-lg border border-teal-800 px-4 py-2 font-medium text-teal-800 hover:bg-teal-50">Abrir no Dashboard</button>
      </form>
      <section aria-labelledby="locations" className="mt-8">
        <h2 id="locations" className="text-xl font-semibold">Unidades</h2>
        {locations.error ? <p role="alert" className="mt-4 text-red-700">Não foi possível carregar as unidades. Tente novamente.</p> : locations.data.length === 0 ? <p className="mt-4 text-slate-600">Nenhuma unidade cadastrada.</p> : (
          <ul className="mt-4 space-y-4">
            {locations.data.map((location) => (
              <li key={location.id} className="rounded-xl border border-slate-200 bg-white p-6">
                <h3 className="break-words font-medium">{location.name}</h3>
                <form action={renameLocation.bind(null, company.id)} className="mt-4 space-y-3">
                  <input type="hidden" name="location_id" value={location.id} />
                  <label htmlFor={`location-${location.id}`} className="block text-sm font-medium">Novo nome da unidade {location.name}</label>
                  <input id={`location-${location.id}`} name="name" defaultValue={location.name} required maxLength={160} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
                  <LocationSubmit>Salvar nome</LocationSubmit>
                </form>
              </li>
            ))}
          </ul>
        )}
        <form action={createLocation.bind(null, company.id)} className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-white p-6">
          <label htmlFor="location-name" className="block text-sm font-medium">Nome da nova unidade</label>
          <input id="location-name" name="name" required maxLength={160} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
          <LocationSubmit>Cadastrar unidade</LocationSubmit>
        </form>
      </section>
      <section aria-labelledby="digital-channels" className="mt-8">
        <h2 id="digital-channels" className="text-xl font-semibold">Presença digital</h2>
        <p className="mt-2 text-sm text-slate-600">Informações cadastradas manualmente, sem verificação externa.</p>
        {locations.error && <p role="alert" className="mt-4 text-red-700">Não foi possível carregar as unidades para os canais. Atualize a página para cadastrar ou editar.</p>}
        {channels.error ? <p role="alert" className="mt-4 text-red-700">Não foi possível carregar os canais. Tente novamente.</p>
          : channels.data.length === 0 ? <p className="mt-4 text-slate-600">Nenhum canal digital cadastrado.</p>
          : <ul className="mt-4 space-y-4">{channels.data.map(channel => {
            const location = locations.data.find(item => item.id === channel.location_id);
            const editable = !locations.error && (channel.location_id === null || !!location);
            return <li key={channel.id} className="rounded-xl border border-slate-200 bg-white p-6">
              <h3 className="font-medium">{channelLabels[channel.type as keyof typeof channelLabels] ?? "Canal digital"}</h3>
              <p className="mt-2 break-words text-sm">{channel.location_id === null ? "Institucional" : `Local — ${location?.name ?? "unidade indisponível"}`}</p>
              <p className="mt-2 break-all text-sm text-slate-600">{channel.url}</p>
              {editable ? <form action={updateDigitalChannel.bind(null, company.id)} className="mt-4 space-y-3">
                <input type="hidden" name="channel_id" value={channel.id} />
                <label htmlFor={`channel-location-${channel.id}`} className="block text-sm font-medium">Unidade</label>
                <select id={`channel-location-${channel.id}`} name="location_id" defaultValue={channel.location_id ?? ""} className="w-full rounded-lg border border-slate-300 px-3 py-2">{locationOptions}</select>
                <label htmlFor={`channel-url-${channel.id}`} className="block text-sm font-medium">URL</label>
                <input id={`channel-url-${channel.id}`} name="url" type="url" required defaultValue={channel.url} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
                <LocationSubmit>Salvar alterações</LocationSubmit>
              </form> : <p role="alert" className="mt-4 text-red-700">Edição indisponível. Atualize a página.</p>}
            </li>;
          })}</ul>}
        {!locations.error && <form action={createDigitalChannel.bind(null, company.id)} className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-white p-6">
          <h3 className="font-medium">Cadastrar canal</h3>
          <label htmlFor="channel-type" className="block text-sm font-medium">Tipo</label>
          <select id="channel-type" name="type" required defaultValue="" className="w-full rounded-lg border border-slate-300 px-3 py-2">
            <option value="" disabled>Selecione</option>
            {Object.entries(channelLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <label htmlFor="channel-location" className="block text-sm font-medium">Unidade</label>
          <select id="channel-location" name="location_id" defaultValue="" className="w-full rounded-lg border border-slate-300 px-3 py-2">{locationOptions}</select>
          <label htmlFor="channel-url" className="block text-sm font-medium">URL</label>
          <input id="channel-url" name="url" type="url" required aria-describedby="channel-url-help" className="w-full rounded-lg border border-slate-300 px-3 py-2" />
          <p id="channel-url-help" className="text-sm text-slate-600">Use uma URL HTTPS válida, sem espaços ou credenciais, com até 2048 caracteres. Informe o endereço do canal ou perfil correspondente. O cadastro não verifica o destino.</p>
          <LocationSubmit>Cadastrar canal</LocationSubmit>
        </form>}
      </section>
      <section aria-labelledby="nfc-plates" className="mt-8">
        <h2 id="nfc-plates" className="text-xl font-semibold">Placas NFC</h2>
        <p className="mt-2 text-sm text-slate-600">Cadastro físico da placa. O código público é gerado pelo sistema e não pode ser alterado. A ativação exige uma configuração utilizável (destino HTTPS ou Menu Digital publicado) e revisão explícita. Somente placas ativas respondem no endereço público.</p>
        {plates.error ? <p role="alert" className="mt-4 text-red-700">Não foi possível carregar as placas. Tente novamente.</p>
          : plates.data.length === 0 ? <p className="mt-4 text-slate-600">Nenhuma placa NFC cadastrada.</p>
          : <ul className="mt-4 space-y-4">{plates.data.map(plate => {
            const location = locations.data.find(item => item.id === plate.location_id);
            return <li key={plate.id} className="rounded-xl border border-slate-200 bg-white p-6">
              <p className="break-all font-mono font-medium" data-testid="plate-code">{plate.public_code}</p>
              <p className="mt-2 text-sm">Estado: {plateStatusLabel(plate.status)}</p>
              <p className="mt-1 text-sm" data-testid="plate-security">
                Segurança: {blocks.error ? "situação de bloqueio indisponível no momento"
                  : openBlocks.has(plate.id) ? <span className="rounded-md border border-red-300 bg-red-50 px-2 py-0.5 font-semibold text-red-800">Bloqueada</span>
                  : "Sem bloqueio"}
              </p>
              <p className="mt-1 break-words text-sm">{plate.location_id === null ? "Sem unidade" : `Unidade — ${location?.name ?? "unidade indisponível"}`}</p>
              <p className="mt-1 text-sm text-slate-600">Cadastrada em: <time dateTime={plate.created_at}>{new Date(plate.created_at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}</time></p>
              <p className={`mt-1 text-sm ${plate.current_configuration_id && configurations?.get(plate.current_configuration_id)?.mode === "MENU" ? "break-words" : "break-all"}`}
                data-testid="plate-destination">
                {plate.current_configuration_id === null ? "Nenhum destino publicado"
                  : destinationsFailed ? "Destino indisponível no momento"
                  : configurations?.get(plate.current_configuration_id)?.mode === "MENU"
                  ? `${describeConfiguration(configurations.get(plate.current_configuration_id)!)} (revisão ${plate.configuration_revision})`
                  : `Destino vigente — ${destinations.get(plate.current_configuration_id) ?? "indisponível"} (revisão ${plate.configuration_revision})`}
              </p>
              <PlateActivation companyId={company.id} plate={plate}
                destination={plate.current_configuration_id && configurations?.get(plate.current_configuration_id)
                  ? describeConfiguration(configurations.get(plate.current_configuration_id)!) : undefined}
                review={review?.plateId === plate.id ? review : null}
                blockState={blocks.error || (plate.current_configuration_id !== null && destinationBlocksFailed) ? "UNAVAILABLE"
                  : openBlocks.has(plate.id) ? "BLOCKED"
                  : blockedDestinations.has(currentDestinationOf(plate) ?? "") ? "DESTINATION_BLOCKED" : null} />
              {!blocks.error && <PlateSecurity companyId={company.id} plate={plate} block={openBlocks.get(plate.id) ?? null} currentUserId={user.id}
                pending={platePending?.plateId === plate.id ? platePending : null} />}
            </li>;
          })}</ul>}
        {!locations.error && <form action={createNfcPlate.bind(null, company.id)} className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-white p-6">
          <h3 className="font-medium">Cadastrar placa</h3>
          <label htmlFor="plate-location" className="block text-sm font-medium">Unidade</label>
          <select id="plate-location" name="location_id" defaultValue="" className="w-full rounded-lg border border-slate-300 px-3 py-2">
            <option value="">Sem unidade</option>
            {locations.data.map(location => <option key={location.id} value={location.id}>{location.name}</option>)}
          </select>
          <LocationSubmit>Cadastrar placa</LocationSubmit>
        </form>}
      </section>
      <DestinationBlocks companyId={company.id} currentUserId={user.id} pending={destinationPending}
        failed={destinationBlocksFailed} open={openDestinationBlocks.error ? [] : openDestinationBlocks.data}
        released={releasedDestinationBlocks.error ? null : releasedDestinationBlocks.data} platesUsing={platesUsing} />
      <section aria-labelledby="link-member" className="mt-8 rounded-xl border border-slate-200 bg-white p-6">
        <h2 id="link-member" className="text-xl font-semibold">Vincular usuário existente</h2>
        <p id="user-help" className="mt-2 text-sm text-slate-600">Informe o UUID de um usuário já cadastrado no Supabase Auth. O vínculo terá papel CLIENTE; nenhuma conta será criada.</p>
        <form action={linkMember} className="mt-4 space-y-3">
          <input type="hidden" name="organization_id" value={company.id} />
          <label htmlFor="user-id" className="block text-sm font-medium">UUID do usuário Auth</label>
          <input id="user-id" name="user_id" required maxLength={36} aria-describedby="user-help" className="w-full rounded-lg border border-slate-300 px-3 py-2" />
          <button type="submit" className="rounded-lg bg-teal-800 px-4 py-2 font-medium text-white hover:bg-teal-900">Vincular usuário</button>
        </form>
      </section>
      <section aria-labelledby="members" className="mt-8">
        <h2 id="members" className="text-xl font-semibold">Usuários vinculados</h2>
        <p className="mt-2 text-sm text-slate-600">Os vínculos são identificados pelo UUID. E-mails e perfis do Auth não são consultados nesta área.</p>
        {members.error ? <p role="alert" className="mt-4 text-red-700">Não foi possível carregar os vínculos. Tente novamente.</p> : members.data.length === 0 ? <p className="mt-4 text-slate-600">Nenhum usuário vinculado.</p> : (
          <ul className="mt-4 space-y-4">
            {members.data.map((member) => (
              <li key={member.user_id} className="rounded-xl border border-slate-200 bg-white p-6">
                <p className="break-all font-medium">{member.user_id}</p>
                <p className="mt-2 text-sm text-slate-600">Papel: {member.role}</p>
                <p className="mt-1 text-sm text-slate-600">Vinculado em: <time dateTime={member.created_at}>{new Date(member.created_at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}</time></p>
                <form action={removeMember} className="mt-4 space-y-3">
                  <input type="hidden" name="organization_id" value={company.id} />
                  <input type="hidden" name="user_id" value={member.user_id} />
                  <label className="flex items-start gap-2 text-sm text-slate-700">
                    <input type="checkbox" name="confirmation" value="confirm" required className="mt-1" />
                    <span>Confirmo remover o vínculo deste usuário com esta empresa. A conta Auth e os demais vínculos serão mantidos.</span>
                  </label>
                  <button type="submit" className="rounded-lg border border-red-300 px-4 py-2 font-medium text-red-800 hover:bg-red-50">Remover vínculo</button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

type PlateRow = { id: string; public_code: string; status: string; configuration_revision: number; current_configuration_id: string | null };

// Ativar (PREPARED) / Reativar (INACTIVE): revisao explicita antes da confirmacao.
function PlateActivation({ companyId, plate, destination, review, blockState }: {
  companyId: string; plate: PlateRow; destination: string | undefined; review: ReturnType<typeof parseActivationReview>; blockState: "BLOCKED" | "DESTINATION_BLOCKED" | "UNAVAILABLE" | null;
}) {
  if (plate.status !== "PREPARED" && plate.status !== "INACTIVE") return null;
  const reactivation = plate.status === "INACTIVE";
  const verb = reactivation ? "Reativar" : "Ativar";
  const noun = reactivation ? "reativação" : "ativação";
  // Placa bloqueada (ou situacao de bloqueio indisponivel): nenhuma acao de ativacao e oferecida.
  if (blockState) {
    return <p className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800" data-testid="activation-blocked-note">
      {blockState === "BLOCKED"
        ? `${verb} indisponível: a placa está bloqueada por segurança. O bloqueio é independente do estado operacional; remover o bloqueio não ativa nem reativa a placa.`
        : blockState === "DESTINATION_BLOCKED"
        ? `${verb} indisponível: o destino vigente desta placa está bloqueado por segurança nesta empresa. Publique outro destino ou remova o bloqueio do destino; isso não ativa a placa.`
        : `${verb} indisponível no momento: não foi possível confirmar a situação de bloqueio da placa. Atualize a página.`}
    </p>;
  }
  if (plate.current_configuration_id === null) {
    return <p className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" data-testid="activation-missing-configuration">
      Publique um destino HTTPS válido para esta placa antes da {noun}. Use “Abrir no Dashboard” e acesse NFC.
    </p>;
  }
  const stale = review !== null && (review.expectedStatus !== plate.status || review.baseConfigurationRevision !== plate.configuration_revision);
  if (review && !stale) {
    return (
      <section id="activation-review" aria-labelledby={`activation-title-${plate.id}`} className="mt-4 rounded-lg border border-teal-200 bg-slate-50 p-4" data-testid="activation-review">
        <h3 id={`activation-title-${plate.id}`} className="font-medium">Revisar {noun}</h3>
        {review.unknown && (
          <p role="alert" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" data-testid="activation-unknown">
            Não foi possível confirmar se a {noun} foi concluída. Confira o estado da placa. Se ele ainda não mudou, confirme novamente: a mesma operação é reaproveitada e nunca cria duas transições.
          </p>
        )}
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-[12rem_minmax(0,1fr)]">
          <dt className="font-medium text-slate-600">Placa</dt><dd className="break-all font-mono" data-testid="activation-plate-code">{plate.public_code}</dd>
          <dt className="font-medium text-slate-600">Estado</dt><dd>{plateStatusLabel(plate.status)} → Ativa</dd>
          <dt className="font-medium text-slate-600">Destino vigente</dt><dd className="break-all font-mono" data-testid="activation-destination">{destination ?? "indisponível"}</dd>
          <dt className="font-medium text-slate-600">Revisão da configuração</dt><dd data-testid="activation-revision">{plate.configuration_revision}</dd>
        </dl>
        <p className="mt-3 text-sm text-slate-600">A {noun} muda o estado operacional para Ativa e permite que os clientes da empresa configurem o destino. O endereço público da placa passa a levar ao destino direto ou ao Menu Digital publicado. Na confirmação são verificados o bloqueio de segurança da placa e os bloqueios de destino; no Menu Digital, ao menos um botão visível precisa estar desbloqueado.</p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <form action={confirmPlateActivation.bind(null, companyId)}>
            <input type="hidden" name="plate_id" value={plate.id} />
            <input type="hidden" name="expected_status" value={review.expectedStatus} />
            <input type="hidden" name="base_configuration_revision" value={review.baseConfigurationRevision} />
            <input type="hidden" name="idempotency_key" value={review.idempotencyKey} />
            <input type="hidden" name="confirmation" value="confirm" />
            <NfcSubmit pendingLabel="Confirmando…">{review.unknown ? "Confirmar novamente" : `Confirmar ${noun}`}</NfcSubmit>
          </form>
          <Link href={`/admin/empresas/${companyId}`} prefetch={false} className="min-h-11 rounded-lg border border-slate-200 bg-white px-4 py-2 font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-teal-700">Cancelar</Link>
        </div>
      </section>
    );
  }
  return (
    <div className="mt-4">
      {stale && <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-white p-3 text-sm text-red-800" data-testid="activation-stale-review">
        O estado ou a configuração desta placa mudou desde a revisão. Revise novamente.
      </p>}
      <form action={reviewPlateActivation.bind(null, companyId)}>
        <input type="hidden" name="plate_id" value={plate.id} />
        <NfcSubmit pendingLabel="Preparando revisão…">{`${verb} placa`}</NfcSubmit>
      </form>
    </div>
  );
}

type BlockRow = { id: string; applied_reason: string; applied_at: string; applied_by: string };
const blockedAt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });

// Bloqueio de SEGURANCA, independente do estado operacional. Formulario unico com motivo e
// confirmacao obrigatoria (E12); em UNKNOWN, reapresenta a MESMA chave e o MESMO motivo.
function PlateSecurity({ companyId, plate, block, currentUserId, pending }: {
  companyId: string; plate: PlateRow; block: BlockRow | null; currentUserId: string; pending: PendingBlock | null;
}) {
  const operation = pending?.operation ?? (block ? "UNBLOCK" : "BLOCK");
  const expectedBlockId = pending ? pending.expectedBlockId : block?.id ?? null;
  const idempotencyKey = pending?.idempotencyKey ?? (operation === "BLOCK" ? newBlockKey() : newUnblockKey());
  const blocking = operation === "BLOCK";
  const reasonId = `block-reason-${plate.id}`;
  return (
    <section id={`plate-security-${plate.id}`} aria-labelledby={`security-title-${plate.id}`} className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4" data-testid="plate-security-panel">
      <h3 id={`security-title-${plate.id}`} className="font-medium">Bloqueio de segurança</h3>
      {block ? (
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-[10rem_minmax(0,1fr)]" data-testid="block-details">
          <dt className="font-medium text-slate-600">Situação</dt><dd className="font-semibold text-red-800">Bloqueada</dd>
          <dt className="font-medium text-slate-600">Desde</dt><dd><time dateTime={block.applied_at}>{blockedAt.format(new Date(block.applied_at))}</time></dd>
          <dt className="font-medium text-slate-600">Responsável</dt><dd className="break-all">{block.applied_by === currentUserId ? "Você" : block.applied_by}</dd>
          <dt className="font-medium text-slate-600">Motivo</dt><dd className="whitespace-pre-wrap break-words" data-testid="block-reason">{block.applied_reason}</dd>
        </dl>
      ) : <p className="mt-2 text-sm text-slate-600">Esta placa não tem bloqueio de segurança vigente.</p>}
      {pending && (
        <div role="alert" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" data-testid="block-unknown">
          <p>Não foi possível confirmar se o {blocking ? "bloqueio" : "desbloqueio"} foi concluído. Confira a situação acima. Se ela ainda não mudou, confirme novamente: a mesma chave e o mesmo motivo são reaproveitados e nunca criam dois registros.</p>
          <form action={discardPendingBlock.bind(null, companyId)} className="mt-2">
            <button type="submit" className="min-h-11 rounded-lg border border-amber-300 bg-white px-3 py-2 font-medium text-amber-900 hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-teal-700">Descartar pendência</button>
          </form>
        </div>
      )}
      <details className="mt-3" open={pending !== null}>
        <summary className="min-h-11 cursor-pointer py-2 font-medium text-teal-800 focus-visible:outline-2 focus-visible:outline-teal-700">{blocking ? "Bloquear placa" : "Remover bloqueio"}</summary>
        <form action={(blocking ? blockPlateAction : unblockPlateAction).bind(null, companyId)} className="mt-2 space-y-3">
          <input type="hidden" name="plate_id" value={plate.id} />
          <input type="hidden" name="idempotency_key" value={idempotencyKey} />
          {!blocking && <input type="hidden" name="expected_block_id" value={expectedBlockId ?? ""} />}
          <label htmlFor={reasonId} className="block text-sm font-medium">Motivo {blocking ? "do bloqueio" : "da remoção"}</label>
          <textarea id={reasonId} name="reason" required minLength={10} maxLength={500} rows={3} defaultValue={pending?.reason ?? ""}
            aria-describedby={`${reasonId}-help ${reasonId}-effects`} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-teal-700" />
          <p id={`${reasonId}-help`} className="text-sm text-slate-600">Entre 10 e 500 caracteres. Descreva o motivo operacional sem dados pessoais (nome, telefone, e-mail ou documento). Visível somente para a equipe ADSCOM.</p>
          <p id={`${reasonId}-effects`} className="text-sm text-slate-700" data-testid="block-effects">
            {blocking
              ? `Efeitos: a placa não poderá ser ativada nem reativada e não será atendida publicamente enquanto bloqueada. O estado operacional (${plateStatusLabel(plate.status)}) não muda.`
              : `Efeitos: remove o bloqueio de segurança. A placa não é ativada nem reativada; o estado operacional (${plateStatusLabel(plate.status)}) não muda.`}
          </p>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="confirmation" value="confirm" required className="mt-1 h-4 w-4" />
            <span>{blocking ? "Confirmo o bloqueio de segurança desta placa." : "Confirmo a remoção do bloqueio de segurança desta placa."}</span>
          </label>
          <NfcSubmit pendingLabel="Confirmando…">{pending ? "Confirmar novamente" : blocking ? "Bloquear placa" : "Remover bloqueio"}</NfcSubmit>
        </form>
      </details>
    </section>
  );
}

type DestinationBlockRow = { id: string; destination_url: string | null; applied_reason: string; applied_at: string; applied_by: string; affected_plates_at_apply: number | null };
type ReleasedDestinationBlockRow = DestinationBlockRow & { released_reason: string | null; released_at: string | null; released_by: string | null };

// Bloqueios de DESTINO na empresa (incremento 6). URL canonica com comparacao exata; nao bloqueia
// dominio. Formulario unico com motivo e confirmacao; em UNKNOWN, mesma chave e mesmo motivo.
function DestinationBlocks({ companyId, currentUserId, pending, failed, open, released, platesUsing }: {
  companyId: string; currentUserId: string; pending: PendingDestinationBlock | null; failed: boolean;
  open: DestinationBlockRow[]; released: ReleasedDestinationBlockRow[] | null; platesUsing: (url: string) => PlateRow[];
}) {
  const who = (id: string | null) => id === currentUserId ? "Você" : id ?? "—";
  const blockPending = pending?.operation === "BLOCK" ? pending : null;
  return (
    <section id="destination-blocks" aria-labelledby="destination-blocks-title" className="mt-8" data-testid="destination-blocks">
      <h2 id="destination-blocks-title" className="text-xl font-semibold">Destinos bloqueados</h2>
      <p className="mt-2 text-sm text-slate-600">Bloqueio de segurança de uma URL exata nesta empresa. Não altera o estado das placas nem as configurações publicadas; placas com este destino vigente não podem ser ativadas nem reativadas, e o destino não pode ser publicado enquanto bloqueado. Variações de URL (outro caminho, parâmetro ou barra final) são destinos diferentes.</p>
      {failed && <p role="alert" className="mt-4 text-red-700">Não foi possível carregar os destinos bloqueados. Tente novamente.</p>}
      {pending && (
        <div role="alert" className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" data-testid="destination-block-unknown">
          <p>Não foi possível confirmar se o {pending.operation === "BLOCK" ? "bloqueio" : "desbloqueio"} do destino foi concluído. Confira a lista abaixo. Se ela ainda não mudou, confirme novamente: a mesma chave e o mesmo motivo são reaproveitados e nunca criam dois registros.</p>
          <form action={discardPendingBlock.bind(null, companyId)} className="mt-2">
            <button type="submit" className="min-h-11 rounded-lg border border-amber-300 bg-white px-3 py-2 font-medium text-amber-900 hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-teal-700">Descartar pendência</button>
          </form>
        </div>
      )}
      {!failed && (open.length === 0 ? <p className="mt-4 text-slate-600" data-testid="destination-blocks-empty">Nenhum destino bloqueado.</p> : (
        <ul className="mt-4 space-y-4">{open.map(block => {
          const affected = platesUsing(block.destination_url ?? "");
          const unblockPending = pending?.operation === "UNBLOCK" && pending.expectedBlockId === block.id ? pending : null;
          const reasonId = `destination-unblock-reason-${block.id}`;
          return <li key={block.id} className="rounded-xl border border-red-200 bg-white p-6" data-testid="destination-block">
            <p className="break-all font-mono font-medium" data-testid="destination-block-url">{block.destination_url}</p>
            <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-[14rem_minmax(0,1fr)]">
              <dt className="font-medium text-slate-600">Bloqueado desde</dt><dd><time dateTime={block.applied_at}>{blockedAt.format(new Date(block.applied_at))}</time></dd>
              <dt className="font-medium text-slate-600">Responsável</dt><dd className="break-all">{who(block.applied_by)}</dd>
              <dt className="font-medium text-slate-600">Motivo</dt><dd className="whitespace-pre-wrap break-words" data-testid="destination-block-reason">{block.applied_reason}</dd>
              <dt className="font-medium text-slate-600">Placas afetadas no bloqueio (registro histórico)</dt><dd data-testid="destination-block-affected-at-apply">{block.affected_plates_at_apply}</dd>
              <dt className="font-medium text-slate-600">Placas com este destino agora (direto e Menu Digital)</dt>
              <dd data-testid="destination-block-affected-now">{affected.length === 0 ? "Nenhuma" : affected.map(plate => `${plate.public_code} (${plateStatusLabel(plate.status)})`).join(", ")}</dd>
            </dl>
            <details className="mt-3" open={unblockPending !== null}>
              <summary className="min-h-11 cursor-pointer py-2 font-medium text-teal-800 focus-visible:outline-2 focus-visible:outline-teal-700">Remover bloqueio do destino</summary>
              <form action={unblockDestinationAction.bind(null, companyId)} className="mt-2 space-y-3">
                <input type="hidden" name="expected_block_id" value={block.id} />
                <input type="hidden" name="idempotency_key" value={unblockPending?.idempotencyKey ?? newDestinationUnblockKey()} />
                <label htmlFor={reasonId} className="block text-sm font-medium">Motivo da remoção</label>
                <textarea id={reasonId} name="reason" required minLength={10} maxLength={500} rows={3} defaultValue={unblockPending?.reason ?? ""}
                  aria-describedby={`${reasonId}-help`} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-teal-700" />
                <p id={`${reasonId}-help`} className="text-sm text-slate-600">Entre 10 e 500 caracteres, sem dados pessoais. Efeitos: o destino volta a poder ser publicado e usado na ativação; nenhuma placa é ativada ou reativada.</p>
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name="confirmation" value="confirm" required className="mt-1 h-4 w-4" />
                  <span>Confirmo a remoção do bloqueio deste destino.</span>
                </label>
                <NfcSubmit pendingLabel="Confirmando…">{unblockPending ? "Confirmar novamente" : "Remover bloqueio do destino"}</NfcSubmit>
              </form>
            </details>
          </li>;
        })}</ul>
      ))}
      <form action={blockDestinationAction.bind(null, companyId)} className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-white p-6" data-testid="destination-block-form">
        <h3 className="font-medium">Bloquear destino</h3>
        <input type="hidden" name="idempotency_key" value={blockPending?.idempotencyKey ?? newDestinationBlockKey()} />
        <label htmlFor="destination-block-url" className="block text-sm font-medium">URL do destino</label>
        <input id="destination-block-url" name="destination_url" type="url" inputMode="url" required maxLength={2048} autoComplete="off" spellCheck={false}
          defaultValue={blockPending?.destinationUrl ?? ""} aria-describedby="destination-block-url-help" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        <p id="destination-block-url-help" className="text-sm text-slate-600">URL HTTPS exata, no formato canônico: domínio em minúsculas, barra após o domínio, sem porta, credenciais, # ou caracteres comuns codificados.</p>
        <label htmlFor="destination-block-reason" className="block text-sm font-medium">Motivo do bloqueio</label>
        <textarea id="destination-block-reason" name="reason" required minLength={10} maxLength={500} rows={3} defaultValue={blockPending?.reason ?? ""}
          aria-describedby="destination-block-effects" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-teal-700" />
        <p id="destination-block-effects" className="text-sm text-slate-600">Entre 10 e 500 caracteres, sem dados pessoais. Efeitos: placas desta empresa com este destino vigente não poderão ser ativadas nem reativadas e o destino não poderá ser publicado; estados e configurações existentes não mudam.</p>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="confirmation" value="confirm" required className="mt-1 h-4 w-4" />
          <span>Confirmo o bloqueio de segurança deste destino nesta empresa.</span>
        </label>
        <NfcSubmit pendingLabel="Confirmando…">{blockPending ? "Confirmar novamente" : "Bloquear destino"}</NfcSubmit>
      </form>
      <details className="mt-4 rounded-xl border border-slate-200 bg-white p-6" data-testid="destination-block-history">
        <summary className="min-h-11 cursor-pointer py-2 font-medium text-teal-800 focus-visible:outline-2 focus-visible:outline-teal-700">Histórico de encerramentos (20 mais recentes)</summary>
        {released === null ? <p role="alert" className="mt-2 text-sm text-red-700">Não foi possível carregar o histórico.</p>
          : released.length === 0 ? <p className="mt-2 text-sm text-slate-600">Nenhum bloqueio de destino encerrado.</p>
          : <ul className="mt-2 space-y-3">{released.map(block => (
            <li key={block.id} className="border-t border-slate-100 pt-3 text-sm">
              <p className="break-all font-mono">{block.destination_url}</p>
              <p className="mt-1 text-slate-600">Bloqueado em <time dateTime={block.applied_at}>{blockedAt.format(new Date(block.applied_at))}</time> por {who(block.applied_by)} ({block.affected_plates_at_apply} placa(s) afetada(s)): <span className="whitespace-pre-wrap break-words">{block.applied_reason}</span></p>
              <p className="mt-1 text-slate-600">Removido em {block.released_at ? <time dateTime={block.released_at}>{blockedAt.format(new Date(block.released_at))}</time> : "—"} por {who(block.released_by)}: <span className="whitespace-pre-wrap break-words">{block.released_reason}</span></p>
            </li>))}</ul>}
      </details>
    </section>
  );
}
