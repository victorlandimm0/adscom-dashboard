import { getOrganizationContext } from "@/lib/organizations/context";
import { createClient } from "@/lib/supabase/server";
import { loadLocationWifi, newWifiPublishKey, wifiSecurityLabels } from "@/lib/nfc/location-wifi";
import { serverPixKeyring } from "@/lib/nfc/pix-keyring";
import { wifiQrMatrix } from "@/lib/nfc/wifi";
import { publishWifiAction } from "../actions";
import { WifiForm } from "./wifi-form";
import { NfcSubmit } from "../../submit-button";
import { PageHeader } from "@/components/ui/layout";
import { Badge, noticeClass } from "@/components/ui/status";
import { cardClass } from "@/components/ui/surface";

export const dynamic = "force-dynamic";

const messages: Record<string, { text: string; success: boolean }> = {
  published: { text: "Wi-Fi publicado. As placas desta unidade já mostram a nova rede.", success: true },
  unpublished: { text: "Desativação publicada. O Wi-Fi saiu da página pública desta unidade.", success: true },
  "confirmation-required": { text: "Marque a confirmação para publicar.", success: false },
  "publish-conflict": { text: "O Wi-Fi mudou desde que esta página foi aberta. Revise a versão atual e publique de novo.", success: false },
  "publish-failed": { text: "Não foi possível publicar. Tente novamente.", success: false },
  "publish-unknown": { text: "Não foi possível confirmar a publicação. Use “Publicar” novamente: a mesma operação é reaproveitada e nunca publica duas vezes.", success: false },
};
const keyPattern = /^wifi-publish-[0-9a-f-]{36}$/;

export default async function LocationWifiPage({ params, searchParams }: {
  params: Promise<{ locationId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { locationId } = await params;
  const search = await searchParams;
  const status = typeof search.status === "string" && Object.hasOwn(messages, search.status) ? search.status : undefined;
  const publishKey = status === "publish-unknown" && typeof search.key === "string" && keyPattern.test(search.key) ? search.key : newWifiPublishKey();
  const { loadFailed, currentOrganization } = await getOrganizationContext();
  const back = { href: "/app/nfc/wifi", label: "Wi-Fi por unidade" };
  if (loadFailed || !currentOrganization) {
    return <section aria-labelledby="page-title"><PageHeader title="Wi-Fi" back={back} />
      <p className={noticeClass("info")}>Selecione uma empresa no cabeçalho.</p></section>;
  }
  const ring = serverPixKeyring();
  const view = await loadLocationWifi(await createClient(), ring, currentOrganization.id, locationId);
  if (view === null || view === "ERROR") {
    return <section aria-labelledby="page-title"><PageHeader title="Wi-Fi" back={back} />
      <p role="alert" className={noticeClass("danger")}>{view === null ? "Unidade indisponível nesta empresa." : "Não foi possível carregar o Wi-Fi. Tente novamente."}</p></section>;
  }
  const { draft, published } = view;
  const network = draft?.network ?? null;
  // Previa autenticada: o MESMO gerador do QR da pagina publica, a partir do rascunho. Nunca vai ao publico.
  const qr = network ? wifiQrMatrix(network) : null;
  const initial = { security: network?.security ?? draft?.security ?? "WPA", ssid: network?.ssid ?? "", password: network?.password ?? "",
    enabled: draft?.enabled ?? true };
  return (
    <section aria-labelledby="page-title">
      <PageHeader title={`Wi-Fi — ${view.location.name}`} back={back}
        description="Rede para visitantes: o cliente vê o nome da rede, copia a senha ou lê o QR Code para conectar." />
      {status && (
        <p role={messages[status].success ? "status" : "alert"} data-testid="wifi-feedback"
          className={noticeClass(messages[status].success ? "success" : "danger", "mb-8")}>{messages[status].text}</p>
      )}
      {!ring && <p role="alert" className={noticeClass("danger", "mb-8")}>Wi-Fi indisponível: a chave de cifragem do servidor não está configurada.</p>}
      {draft && ring && !network && (
        <p role="alert" className={noticeClass("danger", "mb-8")}>Não foi possível ler o rascunho com a chave de cifragem atual. Cadastre a rede novamente.</p>
      )}
      <p className={noticeClass("warning", "mb-8")} data-testid="wifi-exposure-warning">
        Qualquer pessoa que abrir o menu desta unidade poderá ver, copiar e compartilhar a senha publicada. Use uma rede de visitantes,
        separada da rede administrativa. Tirar o Wi-Fi do menu não invalida senhas já copiadas: para isso, troque a senha no roteador.
      </p>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className={`${cardClass} p-6`}>
          <div className="mb-5 flex flex-wrap items-center gap-3">
            <h2 className="font-display text-h3 font-semibold">Rascunho</h2>
            {published
              ? <Badge tone={published.enabled ? "success" : "neutral"}>{published.enabled ? `Publicado (versão ${published.versionNumber})` : "Desativado no público"}</Badge>
              : <Badge tone="warning">Nunca publicado</Badge>}
            {view.pendingChanges && published && <Badge tone="warning">Alterações não publicadas</Badge>}
          </div>
          <WifiForm locationId={view.location.id} revision={draft?.revision ?? 0} initial={initial} />
        </div>
        <aside className={`${cardClass} p-6`} aria-labelledby="wifi-preview-title" data-testid="wifi-preview">
          <h2 id="wifi-preview-title" className="font-display text-h3 font-semibold">Prévia do rascunho</h2>
          {qr && network ? (
            <>
              <p className="mt-2 font-body text-aux text-graphite-600">Aponte a câmera do celular para este QR e confira se ele conecta na rede certa antes de publicar.</p>
              <svg viewBox={`-4 -4 ${qr.size + 8} ${qr.size + 8}`} role="img" aria-label="QR Code do Wi-Fi da prévia"
                shapeRendering="crispEdges" className="mx-auto mt-4 w-full max-w-56 rounded-lg border border-graphite-200">
                <rect x={-4} y={-4} width={qr.size + 8} height={qr.size + 8} fill="#fff" />
                <path d={qr.d} fill="#030407" />
              </svg>
              <dl className="mt-4 grid gap-2 font-body text-aux">
                <div><dt className="text-graphite-600">Rede</dt><dd className="font-semibold break-words whitespace-pre-wrap" data-testid="wifi-preview-ssid">{network.ssid}</dd></div>
                <div><dt className="text-graphite-600">Tipo</dt><dd>{wifiSecurityLabels[network.security]}</dd></div>
                {network.password !== null && (
                  <div><dt className="text-graphite-600">Senha</dt><dd className="font-code break-all whitespace-pre-wrap">{network.password}</dd></div>
                )}
              </dl>
              {!draft?.enabled && <p className={noticeClass("warning", "mt-4")}>Exibição desativada: publicar remove o Wi-Fi da página pública.</p>}
            </>
          ) : <p className="mt-2 font-body text-aux text-graphite-600">Salve o rascunho para ver a prévia.</p>}
        </aside>
      </div>
      {draft && network && view.pendingChanges && (
        <form action={publishWifiAction} className={`${cardClass} mt-8 grid gap-4 p-6`} data-testid="wifi-publish">
          <h2 className="font-display text-h3 font-semibold">Publicar</h2>
          <p className="font-body text-aux text-graphite-600">
            {draft.enabled
              ? "Todas as placas desta unidade passam a mostrar este Wi-Fi na barra da página pública, de uma só vez."
              : "O Wi-Fi sai da página pública de todas as placas desta unidade."}
          </p>
          <input type="hidden" name="location_id" value={view.location.id} />
          <input type="hidden" name="base_draft_revision" value={draft.revision} />
          <input type="hidden" name="base_publication_revision" value={draft.publicationRevision} />
          <input type="hidden" name="idempotency_key" value={publishKey} />
          <label className="flex items-start gap-3 font-body text-aux">
            <input type="checkbox" name="confirmation" value="confirm" required className="mt-1 size-4" />
            <span>{draft.enabled ? "Conferi a prévia e entendo que qualquer visitante do menu poderá ver a senha desta rede." : "Conferi a prévia."}</span>
          </label>
          <div><NfcSubmit pendingLabel="Publicando…">{draft.enabled ? "Publicar Wi-Fi" : "Publicar desativação"}</NfcSubmit></div>
        </form>
      )}
    </section>
  );
}
