"use client";

import { useState } from "react";
import type { Framing, IdentityImage } from "@/lib/nfc/menu-identity";
import { framingStyle, framingZoomUiMax, type LocationDraft } from "@/lib/nfc/menu-identity-editor";
import { saveLocationIdentityAction } from "../identity-actions";
import { buttonClass } from "@/components/ui/button";
import { labelClass } from "@/components/ui/field";

// Identidade de UMA unidade no rascunho (M2.2). Foto: do padrao ou propria (nunca oculta). Capa: do padrao, propria
// ou oculta. Previa da identidade EFETIVA ao vivo, antes de salvar. Sem JavaScript, os mesmos campos sao enviados.
// Imagem propria entra pelo envio (rota com teto proprio); salvar aqui grava modos e enquadramento com a revisao da unidade.
type Mode = "INHERIT" | "REPLACE" | "HIDE";
const radio = "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-full border border-graphite-300 bg-white px-4 text-aux font-semibold transition-colors duration-150 hover:border-graphite-500 has-[:checked]:border-ink has-[:checked]:ring-1 has-[:checked]:ring-ink has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-cobalt-500";

function Sliders({ prefix, framing, onChange, label }: { prefix: string; framing: Framing; onChange: (f: Framing) => void; label: string }) {
  const zoomMax = Math.max(framingZoomUiMax, framing.zoom);
  return (
    <fieldset className="grid gap-3 sm:grid-cols-3">
      <legend className="sr-only">Enquadramento: {label}</legend>
      <label className={labelClass}>Horizontal
        <input name={`${prefix}_focus_x`} type="range" min="0" max="1" step="0.01" value={framing.focusX}
          onChange={(e) => onChange({ ...framing, focusX: Number(e.target.value) })} className="mt-2 w-full accent-ink" />
      </label>
      <label className={labelClass}>Vertical
        <input name={`${prefix}_focus_y`} type="range" min="0" max="1" step="0.01" value={framing.focusY}
          onChange={(e) => onChange({ ...framing, focusY: Number(e.target.value) })} className="mt-2 w-full accent-ink" />
      </label>
      <label className={labelClass}>Zoom ({framing.zoom.toFixed(2)}×)
        <input name={`${prefix}_zoom`} type="range" min="1" max={zoomMax} step="0.05" value={framing.zoom}
          onChange={(e) => onChange({ ...framing, zoom: Number(e.target.value) })} className="mt-2 w-full accent-ink" />
      </label>
    </fieldset>
  );
}

function Picture({ image, url, shape, alt }: { image: IdentityImage | null; url: (assetId: string) => string; shape: "circle" | "wide"; alt: string }) {
  const box = shape === "circle" ? "size-20 shrink-0 overflow-hidden rounded-full border border-graphite-200 bg-graphite-100"
    : "aspect-[3/1] w-full overflow-hidden rounded-field border border-graphite-200 bg-graphite-100";
  if (!image) return <div className={`${box} grid place-items-center text-aux text-graphite-600`}>{shape === "wide" ? "Sem capa" : "Sem foto"}</div>;
  const style = framingStyle(image.framing);
  return (
    <div className={box}>
      {/* eslint-disable-next-line @next/next/no-img-element -- imagem privada servida por rota autenticada */}
      <img src={url(image.assetId)} alt={alt} className="size-full object-cover"
        style={{ objectPosition: style.objectPosition, transform: style.transform, transformOrigin: style.transformOrigin }} />
    </div>
  );
}

export function LocationIdentityEditor({ menuId, location, draft, menuProfile, menuCover, identityRevision }: {
  menuId: string; location: { id: string; name: string }; draft: LocationDraft; menuProfile: IdentityImage | null; menuCover: IdentityImage | null;
  identityRevision: number;
}) {
  const url = (assetId: string) => `/app/nfc/menus/${menuId}/identidade/${assetId}`;
  const ownProfile = draft.profile.mode === "REPLACE" ? draft.profile.image : null;
  const ownCover = draft.cover.mode === "REPLACE" ? draft.cover.image : null;
  const [profileMode, setProfileMode] = useState<Mode>(draft.profile.mode);
  const [coverMode, setCoverMode] = useState<Mode>(draft.cover.mode);
  const [profileFraming, setProfileFraming] = useState<Framing>(ownProfile?.framing ?? { focusX: 0.5, focusY: 0.5, zoom: 1 });
  const [coverFraming, setCoverFraming] = useState<Framing>(ownCover?.framing ?? { focusX: 0.5, focusY: 0.5, zoom: 1 });
  // Identidade EFETIVA com o estado local (antes de salvar).
  const effectiveProfile = profileMode === "REPLACE" && ownProfile ? { assetId: ownProfile.assetId, framing: profileFraming } : menuProfile;
  const effectiveCover = coverMode === "HIDE" ? null : coverMode === "REPLACE" && ownCover ? { assetId: ownCover.assetId, framing: coverFraming } : menuCover;
  const changed = profileMode !== draft.profile.mode || coverMode !== draft.cover.mode
    || (ownProfile !== null && JSON.stringify(profileFraming) !== JSON.stringify(ownProfile.framing))
    || (ownCover !== null && JSON.stringify(coverFraming) !== JSON.stringify(ownCover.framing));
  const summary = (draft.profile.mode === "INHERIT" && draft.cover.mode === "INHERIT") ? "Usa a foto e a capa padrão"
    : `Foto ${draft.profile.mode === "REPLACE" ? "própria" : "do padrão"} · Capa ${draft.cover.mode === "REPLACE" ? "própria" : draft.cover.mode === "HIDE" ? "oculta" : "do padrão"}`;
  const id = (name: string) => `unidade-${location.id}-${name}`;
  const hidden = (form: "edit" | "restore" | "upload") => (
    <>
      <input type="hidden" name="menu_id" value={menuId} />
      <input type="hidden" name="base_revision" value={identityRevision} />
      <input type="hidden" name="location_id" value={location.id} />
      <input type="hidden" name="location_revision" value={draft.revision} />
      {form === "restore" && <input type="hidden" name="intent" value="restore" />}
    </>
  );
  const upload = (kind: "PROFILE" | "COVER", label: string) => (
    <form action={`/app/nfc/menus/${menuId}/identidade`} method="post" encType="multipart/form-data" className="flex flex-wrap items-end gap-3"
      data-testid={`unit-upload-${kind.toLowerCase()}-${location.id}`}>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="location_id" value={location.id} />
      <input type="hidden" name="location_revision" value={draft.revision} />
      <label htmlFor={id(`file-${kind}`)} className={`${labelClass} w-full`}>{label}</label>
      <input id={id(`file-${kind}`)} name="file" type="file" required accept="image/png,image/jpeg,image/webp"
        className="block min-w-0 flex-1 text-aux text-graphite-700 file:mr-3 file:rounded-full file:border-0 file:bg-ink file:px-4 file:py-2 file:text-aux file:font-semibold file:text-paper" />
      <button type="submit" className={buttonClass({ variant: "secondary", size: "sm" })}>Enviar</button>
    </form>
  );
  return (
    <details id={`unidade-${location.id}`} className="group rounded-field border border-graphite-200 bg-white" data-testid={`unit-${location.id}`}>
      <summary className="flex min-h-12 cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-4 py-3 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-500">
        <span className="font-semibold text-ink">{location.name}</span>
        <span className="text-aux text-graphite-600" data-testid={`unit-summary-${location.id}`}>{summary}</span>
      </summary>
      <div className="space-y-6 border-t border-graphite-100 p-4">
        <div className="max-w-xl space-y-3" aria-live="polite">
          <p className="text-aux font-semibold text-ink">Prévia desta unidade</p>
          <Picture image={effectiveCover} url={url} shape="wide" alt={`Capa de ${location.name}`} />
          <div className="flex items-center gap-3">
            <Picture image={effectiveProfile} url={url} shape="circle" alt={`Foto de perfil de ${location.name}`} />
            <p className="text-aux text-graphite-600">
              Foto {profileMode === "REPLACE" ? "própria" : "do padrão"} · Capa {coverMode === "REPLACE" ? "própria" : coverMode === "HIDE" ? "oculta" : menuCover ? "do padrão" : "ausente (padrão sem capa)"}
            </p>
          </div>
        </div>
        <form action={saveLocationIdentityAction} className="space-y-5" data-testid={`unit-form-${location.id}`}>
          {hidden("edit")}
          <fieldset>
            <legend className={labelClass}>Foto de perfil</legend>
            <div className="mt-2 flex flex-wrap gap-2.5">
              <label className={radio}><input type="radio" name="profile_mode" value="INHERIT" checked={profileMode === "INHERIT"}
                onChange={() => setProfileMode("INHERIT")} className="size-4 accent-ink" />Usar a foto padrão</label>
              <label className={radio}><input type="radio" name="profile_mode" value="REPLACE" checked={profileMode === "REPLACE"} disabled={!ownProfile}
                onChange={() => setProfileMode("REPLACE")} className="size-4 accent-ink" />Foto própria</label>
            </div>
            {ownProfile && <input type="hidden" name="profile_asset_id" value={ownProfile.assetId} />}
            {ownProfile && profileMode === "REPLACE" && <div className="mt-3"><Sliders prefix="profile" framing={profileFraming} onChange={setProfileFraming} label="foto da unidade" /></div>}
            {!ownProfile && <p className="mt-2 text-aux text-graphite-600">Para usar uma foto própria, envie uma imagem abaixo.</p>}
          </fieldset>
          <fieldset>
            <legend className={labelClass}>Capa</legend>
            <div className="mt-2 flex flex-wrap gap-2.5">
              <label className={radio}><input type="radio" name="cover_mode" value="INHERIT" checked={coverMode === "INHERIT"}
                onChange={() => setCoverMode("INHERIT")} className="size-4 accent-ink" />Usar a capa padrão</label>
              <label className={radio}><input type="radio" name="cover_mode" value="REPLACE" checked={coverMode === "REPLACE"} disabled={!ownCover}
                onChange={() => setCoverMode("REPLACE")} className="size-4 accent-ink" />Capa própria</label>
              <label className={radio}><input type="radio" name="cover_mode" value="HIDE" checked={coverMode === "HIDE"}
                onChange={() => setCoverMode("HIDE")} className="size-4 accent-ink" />Ocultar a capa</label>
            </div>
            {ownCover && <input type="hidden" name="cover_asset_id" value={ownCover.assetId} />}
            {ownCover && coverMode === "REPLACE" && <div className="mt-3"><Sliders prefix="cover" framing={coverFraming} onChange={setCoverFraming} label="capa da unidade" /></div>}
          </fieldset>
          {(ownProfile && profileMode === "INHERIT") || (ownCover && coverMode !== "REPLACE") ? (
            <p className="text-aux text-graphite-600">Ao salvar com o padrão ou a capa oculta, a imagem própria sai do rascunho desta unidade.</p>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className={buttonClass({ variant: "primary", size: "sm" })}>Salvar unidade</button>
            {changed && <span role="status" className="text-aux font-medium text-graphite-700" data-testid={`unit-unsaved-${location.id}`}>Alterações ainda não salvas.</span>}
          </div>
        </form>
        {(draft.profile.mode !== "INHERIT" || draft.cover.mode !== "INHERIT") && (
          <form action={saveLocationIdentityAction} data-testid={`unit-restore-${location.id}`}>
            {hidden("restore")}
            <button type="submit" className={buttonClass({ variant: "ghost", size: "sm" })}>Restaurar a identidade padrão</button>
            <p className="mt-1 text-aux text-graphite-600">Vale no rascunho; a versão publicada só muda na próxima publicação.</p>
          </form>
        )}
        <div className="space-y-4 border-t border-graphite-100 pt-4">
          {upload("PROFILE", ownProfile ? "Trocar a foto própria" : "Enviar foto própria")}
          {upload("COVER", ownCover ? "Trocar a capa própria" : "Enviar capa própria")}
          <p className="text-aux text-graphite-600">PNG, JPEG ou WebP, até 5 MB e 4096 pixels por lado.</p>
        </div>
      </div>
    </details>
  );
}
