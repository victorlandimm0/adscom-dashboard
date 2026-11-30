"use client";

import { useActionState } from "react";
import { savePixDraftAction, type PixFormState, type PixFormValues } from "../actions";
import { buttonClass } from "@/components/ui/button";
import { FieldHint, Label, fieldClass } from "@/components/ui/field";
import { noticeClass } from "@/components/ui/status";

const fieldMessages: Record<string, string> = {
  keyType: "Escolha o tipo da chave.",
  key: "Chave inválida para o tipo escolhido. CPF/CNPJ com dígitos verificadores corretos; e-mail em formato válido; chave aleatória no formato oficial.",
  merchantName: "Nome do recebedor: até 25 caracteres, sem emojis (acentos são removidos no QR).",
  merchantCity: "Cidade: até 15 caracteres, sem emojis (acentos são removidos no QR).",
  recipient: "Confira os dados do recebedor.",
  request: "Pedido inválido. Atualize a página e tente novamente.",
};
const statusMessages: Partial<Record<PixFormState["status"], string>> = {
  SAVED: "Rascunho salvo. A página pública só muda depois de publicar.",
  CONFLICT: "O Pix desta unidade foi alterado em outra sessão. Atualize a página para ver a versão atual.",
  FORBIDDEN: "Unidade indisponível nesta empresa.",
  UNAVAILABLE: "Pix indisponível: a chave de cifragem do servidor não está configurada.",
  ERROR: "Não foi possível salvar. Tente novamente.",
  UNKNOWN: "Não foi possível confirmar o salvamento. Atualize a página antes de tentar de novo.",
};

export function PixForm({ locationId, revision, initial }: { locationId: string; revision: number; initial: PixFormValues }) {
  const [state, action, pending] = useActionState(savePixDraftAction, { status: "IDLE", revision, values: null } as PixFormState);
  const values = state.values ?? initial;
  const invalid = state.status === "INVALID" ? state.field : undefined;
  const message = state.status === "INVALID" ? fieldMessages[state.field ?? "recipient"] ?? fieldMessages.recipient : statusMessages[state.status];
  // Remonta os campos com os valores devolvidos pela action (somente em memoria).
  const formKey = `${state.status}-${state.revision}`;
  return (
    <form action={action} key={formKey} className="grid gap-5" data-testid="pix-form" autoComplete="off">
      <input type="hidden" name="location_id" value={locationId} />
      <input type="hidden" name="base_revision" value={state.revision} />
      {message && (
        <p role={state.status === "SAVED" ? "status" : "alert"} data-testid="pix-form-feedback"
          className={noticeClass(state.status === "SAVED" ? "success" : "danger")}>{message}</p>
      )}
      <div>
        <Label htmlFor="pix-key-type">Tipo da chave</Label>
        <select id="pix-key-type" name="key_type" defaultValue={values.keyType} className={`${fieldClass} mt-1.5`} aria-invalid={invalid === "keyType"}>
          <option value="CPF">CPF</option>
          <option value="CNPJ">CNPJ</option>
          <option value="EMAIL">E-mail</option>
          <option value="EVP">Chave aleatória</option>
        </select>
      </div>
      <div>
        <Label htmlFor="pix-key">Chave Pix</Label>
        <input id="pix-key" name="key" defaultValue={values.key} required maxLength={256} spellCheck={false} autoCapitalize="none"
          className={`${fieldClass} mt-1.5 font-code`} aria-invalid={invalid === "key"} aria-describedby="pix-key-hint" />
        <FieldHint id="pix-key-hint" error={invalid === "key"}>Telefone não é aceito nesta versão. Validar o formato não confirma a titularidade da chave: confira no app do seu banco.</FieldHint>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <Label htmlFor="pix-name">Nome do recebedor</Label>
          <input id="pix-name" name="merchant_name" defaultValue={values.merchantName} required maxLength={60}
            className={`${fieldClass} mt-1.5`} aria-invalid={invalid === "merchantName"} aria-describedby="pix-name-hint" />
          <FieldHint id="pix-name-hint" error={invalid === "merchantName"}>Até 25 caracteres, como aparece no banco.</FieldHint>
        </div>
        <div>
          <Label htmlFor="pix-city">Cidade</Label>
          <input id="pix-city" name="merchant_city" defaultValue={values.merchantCity} required maxLength={40}
            className={`${fieldClass} mt-1.5`} aria-invalid={invalid === "merchantCity"} aria-describedby="pix-city-hint" />
          <FieldHint id="pix-city-hint" error={invalid === "merchantCity"}>Até 15 caracteres.</FieldHint>
        </div>
      </div>
      <label className="flex items-start gap-3 font-body text-aux text-ink">
        <input type="checkbox" name="enabled" defaultChecked={values.enabled} className="mt-1 size-4" />
        <span><span className="font-semibold">Exibir o Pix na página pública</span><br />
          <span className="text-graphite-600">Desmarcado e publicado, o Pix sai da página das placas desta unidade.</span></span>
      </label>
      <div>
        <button type="submit" disabled={pending} aria-busy={pending} className={buttonClass()}>{pending ? "Salvando…" : "Salvar rascunho"}</button>
      </div>
    </form>
  );
}
