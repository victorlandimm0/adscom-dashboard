import { FuturePanel } from "@/components/ui/future";
import { getOrganizationContext } from "@/lib/organizations/context";
import { createClient } from "@/lib/supabase/server";
import { Fact, formatDate, SettingsFrame, Unavailable } from "../settings-frame";

// Configurações > Acesso (Etapa 2). A RLS deixa cada cliente ler só o PRÓPRIO vínculo (members_select_own_or_admin);
// por isso a página mostra o seu acesso e explica quem gerencia os demais. Convites são futuros.
const invites = [
  { email: "gerente@exemplo.test", role: "Cliente", state: "Convite enviado" },
  { email: "caixa@exemplo.test", role: "Cliente", state: "Aceito" },
];

function InvitesIllustration() {
  return (
    <ul className="divide-y divide-graphite-100 rounded-field border border-graphite-200 bg-white">
      {invites.map(invite => (
        <li key={invite.email} className="flex items-center justify-between gap-3 px-3 py-2.5">
          <span className="min-w-0">
            <span className="block truncate font-body text-aux font-semibold text-ink">{invite.email}</span>
            <span className="block font-body text-xs text-graphite-600">{invite.role}</span>
          </span>
          <span className="shrink-0 rounded-full bg-graphite-100 px-2 py-0.5 font-body text-xs font-semibold text-graphite-700">{invite.state}</span>
        </li>
      ))}
    </ul>
  );
}

export default async function AccessSettingsPage() {
  // A página também valida sessão/contexto; o layout não é a barreira de autorização.
  const { user, isAdmin, currentOrganization } = await getOrganizationContext();
  if (!currentOrganization) return <SettingsFrame current="acesso" hasOrganization={false}>{null}</SettingsFrame>;

  const supabase = await createClient();
  const membership = await supabase.from("organization_members").select("created_at")
    .eq("organization_id", currentOrganization.id).eq("user_id", user.id).maybeSingle();

  return (
    <SettingsFrame current="acesso" hasOrganization>
      <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-16 [&>*]:min-w-0">
        <section aria-labelledby="acesso-titulo">
          <h2 id="acesso-titulo" className="font-display text-h3 font-semibold text-ink">Seu acesso</h2>
          <dl className="mt-4 divide-y divide-graphite-200 border-y border-graphite-200">
            <Fact label="E-mail"><span className="break-all">{user.email ?? "Sem e-mail"}</span></Fact>
            <Fact label="Papel">{isAdmin ? "Administrador ADSCOM" : "Cliente"}</Fact>
            <Fact label="Vínculo com a empresa">
              {membership.error ? "Indisponível" : membership.data ? `Desde ${formatDate(membership.data.created_at)}` : isAdmin ? "Acesso pela administração" : "Não encontrado"}
            </Fact>
          </dl>
          {membership.error && <div className="mt-4"><Unavailable what="o seu vínculo" /></div>}
        </section>

        <section aria-labelledby="pessoas-titulo">
          <h2 id="pessoas-titulo" className="font-display text-h3 font-semibold text-ink">Outras pessoas da empresa</h2>
          <p className="mt-3 max-w-md font-body text-aux leading-relaxed text-graphite-700">
            Por segurança, cada pessoa vê só o próprio acesso. A lista completa, a inclusão e a remoção de pessoas ficam com a equipe ADSCOM.
          </p>
          {isAdmin && <p className="mt-3 max-w-md font-body text-aux leading-relaxed text-graphite-700">Como administrador, você gerencia os vínculos em Administração, na página da empresa.</p>}
        </section>
      </div>

      <div className="mt-12">
        <FuturePanel title="Convidar pessoas" illustration={<InvitesIllustration />}>
          <p>Você vai poder convidar alguém da sua equipe pelo e-mail e acompanhar se o convite foi aceito.</p>
          <p className="text-xs text-graphite-600">Hoje os acessos são criados pela equipe ADSCOM. Os e-mails da ilustração são fictícios.</p>
        </FuturePanel>
      </div>
    </SettingsFrame>
  );
}
