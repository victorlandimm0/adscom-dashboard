import { getOrganizationContext } from "@/lib/organizations/context";
import { createClient } from "@/lib/supabase/server";
import { loadLocationPix, newPixPublishKey, pixKeyTypeLabels } from "@/lib/nfc/location-pix";
import { serverPixKeyring } from "@/lib/nfc/pix-keyring";
import { buildPixCharge } from "@/lib/nfc/public-pix";
import { publishPixAction } from "../actions";
import { PixForm } from "./pix-form";
import { NfcSubmit } from "../../submit-button";
import { PageHeader } from "@/components/ui/layout";
import { Badge, noticeClass } from "@/components/ui/status";
import { cardClass } from "@/components/ui/surface";

export const dynamic = "force-dynamic";

const messages: Record<string, { text: string; success: boolean }> = {
  published: { text: "Pix publicado. As placas desta unidade já mostram a nova versão.", success: true },
  unpublished: { text: "Desativação publicada. O Pix saiu da página pública desta unidade.", success: true },
  "confirmation-required": { text: "Marque a confirmação para publicar.", success: false },
  "publish-conflict": { text: "O Pix mudou desde que esta página foi aberta. Revise a versão atual e publique de novo.", success: false },
  "publish-failed": { text: "Não foi possível publicar. Tente novamente.", success: false },
  "publish-unknown": { text: "Não foi possível confirmar a publicação. Use “Publicar” novamente: a mesma operação é reaproveitada e nunca publica duas vezes.", success: false },
};
const keyPattern = /^pix-publish-[0-9a-f-]{36}$/;

export default async function LocationPixPage({ params, searchParams }: {
  params: Promise<{ locationId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { locationId } = await params;
  const search = await searchParams;
  const status = typeof search.status === "string" && Object.hasOwn(messages, search.status) ? search.status : undefined;
  const publishKey = status === "publish-unknown" && typeof search.key === "string" && keyPattern.test(search.key) ? search.key : newPixPublishKey();
  const { loadFailed, currentOrganization } = await getOrganizationContext();
  const back = { href: "/app/nfc/pix", label: "Pix por unidade" };
  if (loadFailed || !currentOrganization) {
    return <section aria-labelledby="page-title"><PageHeader title="Pix" back={back} />
      <p className={noticeClass("info")}>Selecione uma empresa no cabeçalho.</p></section>;
  }
  const ring = serverPixKeyring();
  const view = await loadLocationPix(await createClient(), ring, currentOrganization.id, locationId);
  if (view === null || view === "ERROR") {
    return <section aria-labelledby="page-title"><PageHeader title="Pix" back={back} />
      <p role="alert" className={noticeClass("danger")}>{view === null ? "Unidade indisponível nesta empresa." : "Não foi possível carregar o Pix. Tente novamente."}</p></section>;
  }
  const { draft, published } = view;
  const recipient = draft?.recipient ?? null;
  // Previa autenticada: o MESMO gerador da pagina publica, a partir do rascunho (sem valor). Nunca vai ao publico.
  const preview = recipient ? buildPixCharge(recipient, "") : null;
  const initial = { keyType: recipient?.keyType ?? draft?.keyType ?? "CPF", key: recipient?.key ?? "", merchantName: recipient?.merchantName ?? "",
    merchantCity: recipient?.merchantCity ?? "", enabled: draft?.enabled ?? true };
  return (
    <section aria-labelledby="page-title">
      <PageHeader title={`Pix — ${view.location.name}`} back={back}
        description="Pix estático com valor opcional informado pelo visitante. Sem integração bancária: o pagamento acontece no app do banco do cliente." />
      {status && (
        <p role={messages[status].success ? "status" : "alert"} data-testid="pix-feedback"
          className={noticeClass(messages[status].success ? "success" : "danger", "mb-8")}>{messages[status].text}</p>
      )}
      {!ring && <p role="alert" className={noticeClass("danger", "mb-8")}>Pix indisponível: a chave de cifragem do servidor não está configurada.</p>}
      {draft && ring && !recipient && (
        <p role="alert" className={noticeClass("danger", "mb-8")}>Não foi possível ler o rascunho com a chave de cifragem atual. Cadastre os dados novamente.</p>
      )}
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className={`${cardClass} p-6`}>
          <div className="mb-5 flex flex-wrap items-center gap-3">
            <h2 className="font-display text-h3 font-semibold">Rascunho</h2>
            {published
              ? <Badge tone={published.enabled ? "success" : "neutral"}>{published.enabled ? `Publicado (versão ${published.versionNumber})` : "Desativado no público"}</Badge>
              : <Badge tone="warning">Nunca publicado</Badge>}
            {view.pendingChanges && published && <Badge tone="warning">Alterações não publicadas</Badge>}
          </div>
          <PixForm locationId={view.location.id} revision={draft?.revision ?? 0} initial={initial} />
        </div>
        <aside className={`${cardClass} p-6`} aria-labelledby="pix-preview-title" data-testid="pix-preview">
          <h2 id="pix-preview-title" className="font-display text-h3 font-semibold">Prévia do rascunho</h2>
          {preview && recipient ? (
            <>
              <p className="mt-2 font-body text-aux text-graphite-600">Leia este QR no app do seu banco e confira o nome do recebedor antes de publicar. Não pague.</p>
              <svg viewBox={`-4 -4 ${preview.qr.size + 8} ${preview.qr.size + 8}`} role="img" aria-label="QR Code Pix da prévia, sem valor"
                shapeRendering="crispEdges" className="mx-auto mt-4 w-full max-w-56 rounded-lg border border-graphite-200">
                <rect x={-4} y={-4} width={preview.qr.size + 8} height={preview.qr.size + 8} fill="#fff" />
                <path d={preview.qr.d} fill="#030407" />
              </svg>
              <dl className="mt-4 grid gap-2 font-body text-aux">
                <div><dt className="text-graphite-600">Recebedor</dt><dd className="font-semibold break-words">{recipient.merchantName} — {recipient.merchantCity}</dd></div>
                <div><dt className="text-graphite-600">Chave ({pixKeyTypeLabels[recipient.keyType]})</dt><dd className="font-code break-all">{recipient.key}</dd></div>
              </dl>
              <label htmlFor="pix-preview-payload" className="mt-4 block font-body text-aux font-semibold">Pix Copia e Cola (sem valor)</label>
              <textarea id="pix-preview-payload" readOnly rows={4} value={preview.payload} data-testid="pix-preview-payload"
                className="mt-1.5 block w-full resize-none rounded-field border border-graphite-300 bg-graphite-50 p-2 font-code text-code break-all" />
              {!draft?.enabled && <p className={noticeClass("warning", "mt-4")}>Exibição desativada: publicar remove o Pix da página pública.</p>}
            </>
          ) : <p className="mt-2 font-body text-aux text-graphite-600">Salve o rascunho para ver a prévia.</p>}
        </aside>
      </div>
      {draft && recipient && view.pendingChanges && (
        <form action={publishPixAction} className={`${cardClass} mt-8 grid gap-4 p-6`} data-testid="pix-publish">
          <h2 className="font-display text-h3 font-semibold">Publicar</h2>
          <p className="font-body text-aux text-graphite-600">
            {draft.enabled
              ? "Todas as placas desta unidade passam a mostrar este Pix na barra da página pública, de uma só vez."
              : "O Pix sai da página pública de todas as placas desta unidade."}
          </p>
          <input type="hidden" name="location_id" value={view.location.id} />
          <input type="hidden" name="base_draft_revision" value={draft.revision} />
          <input type="hidden" name="base_publication_revision" value={draft.publicationRevision} />
          <input type="hidden" name="idempotency_key" value={publishKey} />
          <label className="flex items-start gap-3 font-body text-aux">
            <input type="checkbox" name="confirmation" value="confirm" required className="mt-1 size-4" />
            <span>Conferi a prévia{draft.enabled ? " e o nome do recebedor no app do banco" : ""}.</span>
          </label>
          <div><NfcSubmit pendingLabel="Publicando…">{draft.enabled ? "Publicar Pix" : "Publicar desativação"}</NfcSubmit></div>
        </form>
      )}
    </section>
  );
}
