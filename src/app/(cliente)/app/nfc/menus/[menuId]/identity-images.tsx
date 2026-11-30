import { inheritingLocations, locationDraft, type DraftIdentity } from "@/lib/nfc/menu-identity-editor";
import { removeMenuCoverAction } from "../identity-actions";
import { FramingControls } from "./framing-controls";
import { LocationIdentityEditor } from "./location-identity-editor";
import { buttonClass } from "@/components/ui/button";
import { labelClass } from "@/components/ui/field";
import { noticeClass } from "@/components/ui/status";
import { cardClass } from "@/components/ui/surface";

// Foto de perfil e capa do RASCUNHO (M2.0). Formularios comuns (funcionam sem JavaScript):
// envio pela rota propria com teto proprio; enquadramento e remocao da capa por Server Actions pequenas.
// Nada aqui publica: a versao publica continua igual ate a publicacao (que ainda nao exige a foto neste incremento).
const messages: Record<string, { tone: "success" | "warning" | "danger"; text: string }> = {
  "foto-salva": { tone: "success", text: "Foto de perfil salva no rascunho. A versão pública não mudou." },
  "capa-salva": { tone: "success", text: "Capa salva no rascunho. A versão pública não mudou." },
  "enquadramento-salvo": { tone: "success", text: "Enquadramento salvo no rascunho." },
  "capa-removida": { tone: "success", text: "Capa removida do rascunho." },
  "conflito": { tone: "warning", text: "A identidade foi alterada em outra sessão. Recarregamos a versão atual; confira e tente de novo." },
  "arquivo-grande": { tone: "danger", text: "Arquivo acima de 5 MB. Envie uma imagem menor." },
  "dimensoes": { tone: "danger", text: "Imagem acima de 4096 pixels em um dos lados. Envie uma imagem menor." },
  "formato": { tone: "danger", text: "Formato não aceito. Envie PNG, JPEG ou WebP." },
  "animada": { tone: "danger", text: "Imagens animadas não são aceitas. Envie uma imagem estática." },
  "corrompida": { tone: "danger", text: "Não foi possível ler a imagem. O arquivo pode estar corrompido." },
  "sem-arquivo": { tone: "danger", text: "Escolha um arquivo de imagem antes de enviar." },
  "ocupado": { tone: "warning", text: "Outro envio está em andamento. Aguarde a conclusão e tente de novo." },
  "indisponivel": { tone: "danger", text: "Não foi possível concluir agora. Nada foi alterado; tente novamente." },
  "invalido": { tone: "danger", text: "Pedido inválido. Recarregue a página e tente de novo." },
  "enquadramento-invalido": { tone: "danger", text: "Enquadramento inválido. Ajuste os controles e salve novamente." },
  "confirmar-remocao": { tone: "warning", text: "Marque a confirmação para remover a capa." },
  "unidade-foto-salva": { tone: "success", text: "Foto própria da unidade salva no rascunho. A versão pública não mudou." },
  "unidade-capa-salva": { tone: "success", text: "Capa própria da unidade salva no rascunho. A versão pública não mudou." },
  "unidade-salva": { tone: "success", text: "Identidade da unidade salva no rascunho. A versão pública não mudou." },
  "unidade-heranca-restaurada": { tone: "success", text: "A unidade voltou a usar a foto e a capa padrão no rascunho. A versão publicada só muda na próxima publicação." },
  "unidade-sem-alteracoes": { tone: "warning", text: "Nenhuma alteração para salvar nesta unidade." },
};

function UploadForm({ menuId, kind, baseRevision, label }: { menuId: string; kind: "PROFILE" | "COVER"; baseRevision: number; label: string }) {
  const id = `upload-${kind.toLowerCase()}`;
  return (
    <form action={`/app/nfc/menus/${menuId}/identidade`} method="post" encType="multipart/form-data" className="space-y-3" data-testid={id}>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="base_revision" value={baseRevision} />
      <label htmlFor={`${id}-file`} className={labelClass}>{label}</label>
      <input id={`${id}-file`} name="file" type="file" required accept="image/png,image/jpeg,image/webp" aria-describedby={`${id}-hint`}
        className="block w-full text-aux text-graphite-700 file:mr-3 file:rounded-full file:border-0 file:bg-ink file:px-4 file:py-2 file:text-aux file:font-semibold file:text-paper" />
      <p id={`${id}-hint`} className="text-aux text-graphite-600">PNG, JPEG ou WebP, até 5 MB e 4096 pixels por lado. A imagem é processada antes de ser salva.</p>
      <button type="submit" className={buttonClass({ variant: "primary", size: "sm" })}>Enviar</button>
    </form>
  );
}

export function IdentityImages({ menuId, identity, status, locations }: {
  menuId: string; identity: DraftIdentity | null; status: string | null; locations: { id: string; name: string }[] | null;
}) {
  const message = status && Object.hasOwn(messages, status) ? messages[status] : null;
  const imageUrl = (assetId: string) => `/app/nfc/menus/${menuId}/identidade/${assetId}`;
  const ids = (locations ?? []).map((l) => l.id);
  const names = (list: string[]) => list.map((id) => locations?.find((l) => l.id === id)?.name ?? "Unidade").join(", ");
  // Mudanca no padrao afeta as unidades que HERDAM a parte alterada.
  const inherits = (part: "PROFILE" | "COVER") => {
    if (!identity || ids.length === 0) return null;
    const list = inheritingLocations(identity, part, ids);
    return <p className="text-aux text-graphite-600" data-testid={`inheriting-${part.toLowerCase()}`}>
      {list.length === 0 ? "Nenhuma unidade herda esta imagem." : `Também vale para ${list.length === 1 ? "a unidade que herda" : "as unidades que herdam"}: ${names(list)}.`}
    </p>;
  };
  return (
    <section id="identidade" aria-labelledby="identity-images-title" className={`${cardClass} mb-8 p-6 sm:p-7`} data-testid="identity-images">
      <h2 id="identity-images-title" className="font-display text-h3 font-semibold text-ink">Foto de perfil e capa</h2>
      <p className="mt-1 text-aux text-graphite-600">Fica no rascunho. Nada muda na versão pública até você publicar.</p>
      {message && <p role="status" data-testid="identity-feedback" className={noticeClass(message.tone, "mt-5")}>{message.text}</p>}
      {!identity && <p role="alert" className={noticeClass("danger", "mt-5")}>Não foi possível carregar a foto e a capa. Recarregue a página.</p>}
      {identity && !identity.profile && (
        <p data-testid="profile-required" className={noticeClass("warning", "mt-5")}>
          A foto de perfil é obrigatória para publicar. Envie uma foto para liberar a próxima publicação; a versão já publicada continua no ar.
        </p>
      )}
      {identity && (
        <div className="mt-6 grid gap-8 lg:grid-cols-2">
          <div className="space-y-5" data-testid="identity-profile">
            <h3 className="font-display text-body font-semibold text-ink">Foto de perfil</h3>
            {identity.profile ? (
              <FramingControls menuId={menuId} part="PROFILE" assetId={identity.profile.assetId} imageUrl={imageUrl(identity.profile.assetId)}
                framing={identity.profile.framing} baseRevision={identity.identityRevision} shape="circle" label="Foto de perfil" />
            ) : <p className="text-aux text-graphite-600">Nenhuma foto enviada.</p>}
            <UploadForm menuId={menuId} kind="PROFILE" baseRevision={identity.identityRevision} label={identity.profile ? "Trocar foto de perfil" : "Enviar foto de perfil"} />
            {inherits("PROFILE")}
          </div>
          <div className="space-y-5" data-testid="identity-cover">
            <h3 className="font-display text-body font-semibold text-ink">Capa <span className="font-normal text-graphite-600">(opcional)</span></h3>
            {identity.cover ? (
              <>
                <FramingControls menuId={menuId} part="COVER" assetId={identity.cover.assetId} imageUrl={imageUrl(identity.cover.assetId)}
                  framing={identity.cover.framing} baseRevision={identity.identityRevision} shape="wide" label="Capa" />
                <form action={removeMenuCoverAction} className="flex flex-wrap items-center gap-3" data-testid="remove-cover">
                  <input type="hidden" name="menu_id" value={menuId} />
                  <input type="hidden" name="base_revision" value={identity.identityRevision} />
                  <label className="flex items-center gap-2 text-aux text-graphite-700">
                    <input type="checkbox" name="confirmation" value="confirm" required className="size-4 accent-ink" />
                    Confirmo a remoção da capa do rascunho
                  </label>
                  <button type="submit" className={buttonClass({ variant: "danger", size: "sm" })}>Remover capa</button>
                </form>
              </>
            ) : <p className="text-aux text-graphite-600">Sem capa. O menu funciona sem ela.</p>}
            <UploadForm menuId={menuId} kind="COVER" baseRevision={identity.identityRevision} label={identity.cover ? "Trocar capa" : "Enviar capa"} />
            {inherits("COVER")}
          </div>
        </div>
      )}
      {identity && (
        <section aria-labelledby="identity-units-title" className="mt-8 border-t border-graphite-200 pt-6" id="identidade-unidades" data-testid="identity-units">
          <h3 id="identity-units-title" className="font-display text-body font-semibold text-ink">Identidade por unidade</h3>
          <p className="mt-1 text-aux text-graphite-600">Cada unidade usa a foto e a capa padrão, ou as próprias. A capa também pode ser ocultada. A foto nunca fica oculta.</p>
          {locations === null && <p role="alert" className={noticeClass("danger", "mt-4")}>Não foi possível carregar as unidades. Recarregue a página.</p>}
          {locations !== null && locations.length === 0 && (
            <p className="mt-4 text-aux text-graphite-600" data-testid="identity-units-empty">Esta empresa ainda não tem unidades. Todas as placas usam a identidade padrão.</p>
          )}
          {locations !== null && locations.length > 0 && (
            <div className="mt-4 space-y-3">
              {locations.map((location) => (
                <LocationIdentityEditor key={location.id} menuId={menuId} location={location} draft={locationDraft(identity, location.id)}
                  menuProfile={identity.profile} menuCover={identity.cover} identityRevision={identity.identityRevision} />
              ))}
            </div>
          )}
        </section>
      )}
    </section>
  );
}
