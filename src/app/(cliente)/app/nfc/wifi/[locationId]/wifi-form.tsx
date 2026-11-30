"use client";

import { useActionState, useState } from "react";
import { saveWifiDraftAction, type WifiFormState, type WifiFormValues } from "../actions";
import { buttonClass } from "@/components/ui/button";
import { FieldHint, Label, fieldClass } from "@/components/ui/field";
import { noticeClass } from "@/components/ui/status";

const fieldMessages: Record<string, string> = {
  security: "Escolha o tipo da rede.",
  ssid: "Nome da rede: de 1 a 32 bytes (cerca de 32 letras sem acento), sem quebras de linha.",
  password: "Senha: de 8 a 63 caracteres sem acentos (letras, números, espaços e símbolos comuns), ou 64 caracteres hexadecimais. Rede aberta não tem senha.",
  network: "Confira os dados da rede.",
  request: "Pedido inválido. Atualize a página e tente novamente.",
};
const statusMessages: Partial<Record<WifiFormState["status"], string>> = {
  SAVED: "Rascunho salvo. A página pública só muda depois de publicar.",
  CONFLICT: "O Wi-Fi desta unidade foi alterado em outra sessão. Atualize a página para ver a versão atual.",
  FORBIDDEN: "Unidade indisponível nesta empresa.",
  UNAVAILABLE: "Wi-Fi indisponível: a chave de cifragem do servidor não está configurada.",
  ERROR: "Não foi possível salvar. Tente novamente.",
  UNKNOWN: "Não foi possível confirmar o salvamento. Atualize a página antes de tentar de novo.",
};

export function WifiForm({ locationId, revision, initial }: { locationId: string; revision: number; initial: WifiFormValues }) {
  const [state, action, pending] = useActionState(saveWifiDraftAction, { status: "IDLE", revision, values: null } as WifiFormState);
  const values = state.values ?? initial;
  const [security, setSecurity] = useState(values.security);
  const invalid = state.status === "INVALID" ? state.field : undefined;
  const message = state.status === "INVALID" ? fieldMessages[state.field ?? "network"] ?? fieldMessages.network : statusMessages[state.status];
  const formKey = `${state.status}-${state.revision}`;
  return (
    <form action={action} key={formKey} className="grid gap-5" data-testid="wifi-form" autoComplete="off">
      <input type="hidden" name="location_id" value={locationId} />
      <input type="hidden" name="base_revision" value={state.revision} />
      {message && (
        <p role={state.status === "SAVED" ? "status" : "alert"} data-testid="wifi-form-feedback"
          className={noticeClass(state.status === "SAVED" ? "success" : "danger")}>{message}</p>
      )}
      <div>
        <Label htmlFor="wifi-ssid">Nome da rede (SSID)</Label>
        <input id="wifi-ssid" name="ssid" defaultValue={values.ssid} required maxLength={64} spellCheck={false} autoCapitalize="none"
          className={`${fieldClass} mt-1.5`} aria-invalid={invalid === "ssid"} aria-describedby="wifi-ssid-hint" />
        <FieldHint id="wifi-ssid-hint" error={invalid === "ssid"}>Exatamente como aparece na lista de redes do celular, incluindo maiúsculas e espaços.</FieldHint>
      </div>
      <div>
        <Label htmlFor="wifi-security">Tipo da rede</Label>
        <select id="wifi-security" name="security" defaultValue={values.security} onChange={event => setSecurity(event.target.value)}
          className={`${fieldClass} mt-1.5`} aria-invalid={invalid === "security"}>
          <option value="WPA">Com senha (WPA, WPA2 ou WPA3)</option>
          <option value="OPEN">Aberta (sem senha)</option>
        </select>
      </div>
      {security !== "OPEN" && (
        <div>
          <Label htmlFor="wifi-password">Senha</Label>
          <input id="wifi-password" name="password" type="text" defaultValue={values.password} required maxLength={64} spellCheck={false}
            autoCapitalize="none" autoComplete="off" className={`${fieldClass} mt-1.5 font-code`} aria-invalid={invalid === "password"}
            aria-describedby="wifi-password-hint" />
          <FieldHint id="wifi-password-hint" error={invalid === "password"}>De 8 a 63 caracteres, sem acentos. Espaços contam.</FieldHint>
        </div>
      )}
      <label className="flex items-start gap-3 font-body text-aux text-ink">
        <input type="checkbox" name="enabled" defaultChecked={values.enabled} className="mt-1 size-4" />
        <span><span className="font-semibold">Exibir o Wi-Fi na página pública</span><br />
          <span className="text-graphite-600">Desmarcado e publicado, o Wi-Fi sai da página das placas desta unidade.</span></span>
      </label>
      <div>
        <button type="submit" disabled={pending} aria-busy={pending} className={buttonClass()}>{pending ? "Salvando…" : "Salvar rascunho"}</button>
      </div>
    </form>
  );
}
