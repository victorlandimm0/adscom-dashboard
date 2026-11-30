import { FutureFeature } from "@/components/ui/future";
import { cx } from "@/components/ui/cx";
import { getOrganizationContext } from "@/lib/organizations/context";

// ADSCOM Agent: produto FUTURO e independente do NFC (docs/nfc-produto.md §7), único com mensalidade prevista.
// A ilustração usa uma conversa fictícia; nada aqui conecta WhatsApp, lê mensagens ou cobra.
const chat: { from: "client" | "agent"; text: string }[] = [
  { from: "client", text: "Oi! Vocês abrem no domingo?" },
  { from: "agent", text: "Abrimos, sim: das 11h às 16h, na Rua das Flores, 120." },
  { from: "client", text: "Dá para fazer uma encomenda de bolo?" },
  { from: "agent", text: "Encomendas são com a equipe. Já avisei e alguém responde por aqui." },
];

function ChatIllustration() {
  return (
    <div className="mx-auto max-w-sm rounded-card border border-graphite-200 bg-paper p-3 shadow-card">
      <div className="flex items-center gap-2.5 border-b border-graphite-200 px-1 pb-3">
        <span className="flex size-8 items-center justify-center rounded-full bg-ink font-display text-xs font-bold text-paper">CE</span>
        <span className="leading-tight">
          <span className="block font-body text-aux font-semibold text-ink">Café Exemplo (fictício)</span>
          <span className="block font-body text-xs text-graphite-600">Atendimento automático</span>
        </span>
      </div>
      <ul className="space-y-2 px-1 pt-3">
        {chat.map((message, index) => (
          <li key={index} className={cx("flex", message.from === "agent" ? "justify-start" : "justify-end")}>
            <p className={cx("max-w-[82%] rounded-2xl px-3.5 py-2 font-body text-aux leading-snug",
              message.from === "agent" ? "rounded-bl-md border border-graphite-200 bg-white text-ink" : "rounded-br-md bg-ink text-paper")}>{message.text}</p>
          </li>
        ))}
      </ul>
      <p className="mt-3 flex items-center gap-2 px-1 font-body text-xs text-graphite-600">
        <span className="size-1.5 rounded-full bg-cobalt-500" />Conversa passada para a equipe
      </p>
    </div>
  );
}

export default async function AgentPage() {
  // A página também valida sessão/contexto; o layout não é a barreira de autorização.
  await getOrganizationContext();
  return (
    <FutureFeature title="ADSCOM Agent" illustration={<ChatIllustration />}
      description="Um agente de inteligência artificial que atende os clientes do seu negócio pelo WhatsApp e passa para a sua equipe o que precisa de uma pessoa."
      points={[
        "Responder as perguntas que se repetem, como horário, endereço e formas de pagamento.",
        "Falar só o que você cadastrar sobre o negócio, com respostas que você revisa antes.",
        "Funcionar sem placa NFC: o Agent é um produto à parte, com mensalidade.",
      ]}
      status="Em planejamento. Ainda não há conversas, números de WhatsApp ou cobranças neste painel, e a conversa da ilustração é fictícia." />
  );
}
