import { activationMessages, isActivationStatus } from "@/lib/nfc/plate-lifecycle-flow";
import { blockMessages, isBlockStatus } from "@/lib/nfc/plate-blocks-flow";

const messages: Record<string, string> = {
  "channel-created": "Canal cadastrado.",
  "channel-updated": "Canal atualizado.",
  "invalid-channel-type": "Selecione um tipo de canal válido.",
  "invalid-channel-url": "Informe uma URL HTTPS válida, sem espaços ou credenciais, com até 2048 caracteres.",
  "plate-created": "Placa NFC cadastrada no estado Preparada.",
  created: "Empresa cadastrada.",
  "location-created": "Unidade cadastrada.",
  "location-updated": "Unidade atualizada.",
  "invalid-location-name": "Informe um nome de unidade entre 1 e 160 caracteres após remover espaços nas extremidades.",
  linked: "Usuário vinculado como CLIENTE.",
  removed: "Vínculo removido. O usuário Auth e os demais vínculos foram preservados.",
  "invalid-name": "Informe um nome de empresa entre 1 e 160 caracteres após remover espaços nas extremidades.",
  "invalid-id": "Informe um UUID válido.",
  duplicate: "Este usuário já está vinculado à empresa.",
  "not-found": "Usuário ou empresa não encontrado. Confira o UUID informado.",
  "confirmation-required": "Confirme a remoção do vínculo antes de continuar.",
  unavailable: "Registro indisponível ou sem acesso. Atualize a página.",
  failed: "Não foi possível concluir a operação. Tente novamente.",
};

export function AdminFeedback({ status }: { status?: string }) {
  // Ativacao/reativacao de placas: mensagens do proprio fluxo (sem promessa de URL publica).
  if (isActivationStatus(status)) {
    const { text, success } = activationMessages[status];
    return <p role={success ? "status" : "alert"} data-testid="activation-feedback" className={`mb-6 rounded-lg border bg-white p-4 text-sm ${success ? "border-teal-200 text-teal-900" : "border-red-200 text-red-800"}`}>{text}</p>;
  }
  // Bloqueio/desbloqueio de seguranca: mensagens proprias, sem repetir o motivo informado.
  if (isBlockStatus(status)) {
    const { text, success } = blockMessages[status];
    return <p role={success ? "status" : "alert"} data-testid="block-feedback" className={`mb-6 rounded-lg border bg-white p-4 text-sm ${success ? "border-teal-200 text-teal-900" : status === "block-unknown" || status === "block-unknown-manual" ? "border-amber-300 bg-amber-50 text-amber-900" : "border-red-200 text-red-800"}`}>{text}</p>;
  }
  if (!status || !Object.hasOwn(messages, status)) return null;
  const success = ["created", "linked", "removed", "location-created", "location-updated", "channel-created", "channel-updated", "plate-created"].includes(status);
  return <p role={success ? "status" : "alert"} className={`mb-6 rounded-lg border bg-white p-4 text-sm ${success ? "border-teal-200 text-teal-900" : "border-red-200 text-red-800"}`}>{messages[status]}</p>;
}
