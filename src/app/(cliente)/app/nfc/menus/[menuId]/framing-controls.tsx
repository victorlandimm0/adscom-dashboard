"use client";

import { useState } from "react";
import type { Framing } from "@/lib/nfc/menu-identity";
import { framingStyle, framingZoomUiMax } from "@/lib/nfc/menu-identity-editor";
import { saveIdentityFramingAction } from "../identity-actions";
import { buttonClass } from "@/components/ui/button";
import { labelClass } from "@/components/ui/field";

// Enquadramento ajustavel (M2.0): foco horizontal/vertical e zoom, com previa ao vivo. Sem JavaScript, os mesmos
// controles enviam os valores. O valor salvo e sempre o ponto de partida (nunca recentralizado em silencio); um zoom
// salvo acima do teto da interface estende o controle ate ele.
export function FramingControls({ menuId, part, assetId, imageUrl, framing, baseRevision, shape, label }: {
  menuId: string; part: "PROFILE" | "COVER"; assetId: string; imageUrl: string; framing: Framing; baseRevision: number;
  shape: "circle" | "wide"; label: string;
}) {
  const [focusX, setFocusX] = useState(framing.focusX);
  const [focusY, setFocusY] = useState(framing.focusY);
  const [zoom, setZoom] = useState(framing.zoom);
  const style = framingStyle({ focusX, focusY, zoom });
  const zoomMax = Math.max(framingZoomUiMax, framing.zoom);
  const id = (name: string) => `${part.toLowerCase()}-${name}`;
  const changed = focusX !== framing.focusX || focusY !== framing.focusY || zoom !== framing.zoom;
  return (
    <form action={saveIdentityFramingAction} className="space-y-4" data-testid={`framing-form-${part.toLowerCase()}`}>
      <input type="hidden" name="menu_id" value={menuId} />
      <input type="hidden" name="part" value={part} />
      <input type="hidden" name="asset_id" value={assetId} />
      <input type="hidden" name="base_revision" value={baseRevision} />
      <div className={shape === "circle" ? "size-28 overflow-hidden rounded-full border border-graphite-200 bg-graphite-100"
        : "aspect-[3/1] w-full overflow-hidden rounded-field border border-graphite-200 bg-graphite-100"}>
        {/* eslint-disable-next-line @next/next/no-img-element -- imagem privada servida por rota autenticada, sem otimizador */}
        <img src={imageUrl} alt={label} className="size-full object-cover"
          style={{ objectPosition: style.objectPosition, transform: style.transform, transformOrigin: style.transformOrigin }} />
      </div>
      <fieldset className="grid gap-3 sm:grid-cols-3">
        <legend className="sr-only">Enquadramento: {label}</legend>
        <label htmlFor={id("x")} className={labelClass}>Horizontal
          <input id={id("x")} name="focus_x" type="range" min="0" max="1" step="0.01" value={focusX}
            onChange={(event) => setFocusX(Number(event.target.value))} className="mt-2 w-full accent-ink" />
        </label>
        <label htmlFor={id("y")} className={labelClass}>Vertical
          <input id={id("y")} name="focus_y" type="range" min="0" max="1" step="0.01" value={focusY}
            onChange={(event) => setFocusY(Number(event.target.value))} className="mt-2 w-full accent-ink" />
        </label>
        <label htmlFor={id("zoom")} className={labelClass}>Zoom ({zoom.toFixed(2)}×)
          <input id={id("zoom")} name="zoom" type="range" min="1" max={zoomMax} step="0.05" value={zoom}
            onChange={(event) => setZoom(Number(event.target.value))} className="mt-2 w-full accent-ink" />
        </label>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={buttonClass({ variant: "secondary", size: "sm" })}>Salvar enquadramento</button>
        {changed && <span className="text-aux text-graphite-600" role="status">Ajuste ainda não salvo.</span>}
      </div>
    </form>
  );
}
