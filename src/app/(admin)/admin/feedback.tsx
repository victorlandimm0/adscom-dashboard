import { activationMessages, isActivationStatus } from "@/lib/nfc/plate-lifecycle-flow";
import { blockMessages, isBlockStatus } from "@/lib/nfc/plate-blocks-flow";
import { noticeClass } from "@/components/ui/status";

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
    return <p role={success ? "status" : "alert"} data-testid="activation-feedback" className={noticeClass(success ? "success" : "danger", "mb-6")}>{text}</p>;
  }
  // Bloqueio/desbloqueio de seguranca: mensagens proprias, sem repetir o motivo informado.
  if (isBlockStatus(status)) {
    const { text, success } = blockMessages[status];
    return <p role={success ? "status" : "alert"} data-testid="block-feedback" className={noticeClass(success ? "success" : status === "block-unknown" || status === "block-unknown-manual" ? "warning" : "danger", "mb-6")}>{text}</p>;
  }
  if (!status || !Object.hasOwn(messages, status)) return null;
  const success = ["created", "linked", "removed", "location-created", "location-updated", "channel-created", "channel-updated", "plate-created"].includes(status);
  return <p role={success ? "status" : "alert"} className={noticeClass(success ? "success" : "danger", "mb-6")}>{messages[status]}</p>;
}
