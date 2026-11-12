# ADSCOM Dashboard — instruções para agentes

## Contexto e estado

SaaS B2B multiempresa da ADSCOM para acompanhar a evolução da presença digital dos clientes. ENTRAR, ESTRUTURAR e CRESCER são estágios; SOLUTIONS é uma vertical de tecnologia, não uma etapa obrigatória.

Estado consolidado em 30/09/2026: Etapas 01–07 implementadas. Login/logout e sessão SSR, shell com seis placeholders, contexto de empresa e administração mínima estão disponíveis. Empresa única é automática; múltiplas exigem seleção em cookie de sessão HTTP-only revalidado contra sessão/RLS. `/admin` exige ADMIN_ADSCOM no banco em cada página/action e permite criar empresas, vincular usuários Auth existentes por UUID como CLIENTE e remover vínculos com confirmação.

A Etapa 08 consolida documentação e executa a suíte existente; resultados e pendências em docs/consolidacao.md. O usuário confirmou a revisão manual da Etapa 07, incluindo seleção após refresh, revogação mesmo com cookie antigo e preservação de Auth/outros vínculos. A validação manual remota de ADMIN_ADSCOM e clientes A/B na Etapa 05 também foi informada pelo usuário. Essas confirmações não são testes remotos executados pelo agente; o ambiente da nova revisão manual não foi especificado.

Há uma migration de fundação, aplicada e validada localmente, sem alterações nas Etapas 05–08. O agente não executou operações remotas. Leia README.md, docs/arquitetura.md, docs/plano-mvp.md, docs/supabase.md, docs/autenticacao.md, docs/dashboard.md e docs/administracao.md antes de alterar. `npm run test:dashboard` inclui HTTP/RLS, dashboard e administração; exige Supabase local e não deve rodar com dev/build concorrente. Não há módulos de negócio nem integrações. Etapa 09 não iniciada.

V1 NFC, incremento 1 (10/11/2026): cadastro administrativo de placas em PREPARED (`nfc_plates`, migration `20261109000100`) e listagem somente leitura em `/app/nfc`, validados localmente; migration pendente no remoto. Incremento 2 (10/11/2026): configuração publicada da placa em modo direto HTTPS por RPC transacional única (`nfc_plate_configurations`, migration `20261110000100`, wrapper `public.nfc_configure_plate_direct`, corpo DEFINER em `nfc_private`, módulo `src/lib/nfc/plate-configuration.ts`, sem interface), validada localmente; pendente no remoto. Ver docs/supabase.md. Incremento 3 (10/11/2026): interface `/app/nfc/[plateId]` (editar → revisar → confirmar) sobre o mesmo módulo/RPC, sem nova migration; ver docs/dashboard.md. Incremento 4 (10/11/2026): ativação/reativação exclusiva de ADMIN_ADSCOM por RPC única `public.nfc_activate_plate` (migration `20261111000100`, dono `nfc_lifecycle_owner`, histórico imutável `nfc_plate_status_transitions`, UI em `/admin/empresas/[id]`), validada localmente; pendente no remoto. Incremento 5 (10/11/2026): bloqueio/desbloqueio de segurança de placas, exclusivo de ADMIN_ADSCOM (`nfc_security_blocks`, RPCs `public.nfc_block_plate`/`public.nfc_unblock_plate`, migration `20261112000100`), integrado à ativação (PT423), validado localmente; pendente no remoto. Incremento 6 (11/11/2026): bloqueio de segurança de destinos por URL canônica exata na organização (`nfc_block_destination`/`nfc_unblock_destination`, migration `20261113000100`), validador de URL endurecido (F3), publicação e ativação recusam destino bloqueado (PT423), validado localmente; pendente no remoto. Incremento 7 (11/11/2026): resolver público `/p/{codigo}` sem autenticação, com identidade de banco dedicada (`nfc_resolver_executor` só executa `nfc_private.resolve_plate`; conexão server-only `NFC_RESOLVER_DATABASE_URL`, nunca credencial privilegiada), 302/404 neutro/503, hosts públicos privados e vazios, sufixos reservados (H8), migration `20261114000100`, validado localmente; pendente no remoto. Antes da produção: rate limiting, domínio e hosts reais, pooler/TLS hospedados (ver docs/supabase.md). Incremento 08A (11/11/2026): fundação de dados do Menu Digital Inteligente (`nfc_menus`, `nfc_menu_draft_buttons`, `nfc_menu_publications`, `nfc_menu_publication_buttons`, migration `20261115000100`), dono técnico exclusivo `nfc_menu_owner`, RPCs `public.nfc_create_menu`/`nfc_save_menu_draft`/`nfc_publish_menu`, módulos `src/lib/nfc/menus.ts` e `menu-text.ts` (NFC e contagem por pontos de código), sem interface; validado localmente; pendente no remoto. Incremento 08B (12/11/2026): associação placa → menu (`nfc_plate_configurations.mode = 'MENU'` com `menu_id`, FK composta pela empresa, exclusivo com DIRECT), `nfc_menus.scope_revision` monotônica, publicação confirma o alcance (`nfc_publish_menu` com `base_scope_revision`, PT409), RPC `public.nfc_configure_plate_menu` (dono `nfc_configuration_owner`), migration `20261116000100`, telas somente com compatibilidade de leitura; validado localmente; pendente no remoto. Incremento 08C (12/11/2026): resolver e página pública do menu em `/p/{codigo}` (única entrada), somente com a publicação vigente e os botões visíveis, válidos e desbloqueados a cada acesso; HTML no servidor, sem JavaScript, com CSP por hash. Ativação, reativação e troca para MENU em placa ACTIVE (CLIENTE e ADMIN) exigem, na confirmação, pelo menos 1 botão utilizável (PT422/PT423); o trigger garante que placa ACTIVE em MENU sempre aponte para menu publicado. Impacto de bloqueio de destino passa a contar DIRECT + MENU (C9). Migration `20261117000100`; validado localmente; pendente no remoto. Incremento 08D.1 (12/11/2026): editor do Menu Digital no Dashboard (`/app/nfc/menus`, editor, pré-visualização autenticada `/previa` com `renderMenuPage`, revisão e publicação `/publicar`), leituras de segurança `public.nfc_menu_draft_status` (rascunho + revisões, dono `nfc_menu_owner`) e `public.nfc_menu_scope` (alcance + placas, dono `nfc_configuration_owner`) que devolvem só booleanos de bloqueio (CLIENTE continua sem ler `nfc_security_blocks`), migration `20261118000100`; validado localmente; pendente no remoto. Incremento 08D.2 (12/11/2026): associação de Menu Digital pela página da placa `/app/nfc/[plateId]` (selecionar menu publicado → revisar → confirmar com caixa; troca de menu; volta ao DIRECT com o último destino direto como sugestão editável), sem migration, reaproveitando `nfc_configure_plate_menu`/`nfc_configure_plate_direct`; CLIENTE só em placa ACTIVE, ADMIN em qualquer estado; validado localmente; ver docs/dashboard.md. Logo (08E), demais tipos e canais (08F) não iniciados. Desativação, bloqueio por domínio, domínio público definitivo, rate limiting e eventos seguem fora do escopo até novo recorte aprovado.

## Stack definida

Next.js com App Router, TypeScript em modo estrito e Tailwind CSS; PostgreSQL, Supabase e Supabase Auth; GitHub; produção planejada em Hostinger com suporte Node.js/Next.js. Não depender de recursos exclusivos da Vercel. Versões diretas estão fixadas em package.json, com package-lock.json. Node 24.14.1 é a versão de referência, registrada em .nvmrc; consulte README.md para comandos e validação.

## Princípios e convenções

- Manter uma aplicação e um banco: sem microsserviços, ORM, framework de permissões ou camadas genéricas sem necessidade demonstrada.
- Usar npm inicialmente; adicionar dependências apenas com propósito claro.
- Código e nomes SQL em inglês; documentação e interface em português. Tabelas/colunas em snake_case; TypeScript em camelCase e componentes em PascalCase.
- Preferir Server Components; usar componentes de cliente apenas para interação que exija navegador.
- Validar entradas no servidor. Agrupar código por responsabilidade concreta; extrair abstrações somente quando houver repetição real.
- Registrar evolução do banco em migrações SQL versionadas; não alterar produção manualmente como fluxo normal.
- Não apresentar dados fictícios como integrações reais. Estados vazios devem explicar a ausência de dados.

## Segurança e multi-tenancy

- Supabase Auth é a fonte de identidade. Nunca armazenar senhas em tabelas próprias.
- ADMIN_ADSCOM é um papel global confiável; CLIENTE é um papel de vínculo com empresa. Nunca conceder papel global a partir de formulário, user_metadata ou parâmetro do cliente.
- Toda tabela de negócio pertencente a uma empresa deve ter organization_id obrigatório, FK e índice apropriado. Exceções globais devem ser explícitas e justificadas.
- Ativar RLS e definir grants mínimos na mesma migração que cria qualquer tabela acessível pela API. Sem política aplicável, negar acesso.
- Verificar sessão e autorização em cada operação de servidor; RLS é uma segunda barreira obrigatória, inclusive para acesso direto à API Supabase.
- IDs da URL, cookies de empresa selecionada e filtros do frontend não provam autorização.
- Aplicar USING e WITH CHECK conforme a operação, impedindo mover registros para outra empresa. FKs compostas devem impedir referências entre empresas em relações futuras.
- Usuários clientes não podem criar vínculos, conceder papéis nem se promover. Revogações devem ser consultadas no banco, sem depender de papéis desatualizados em JWT.
- Não usar chave privilegiada em consultas comuns. service_role/secret contorna RLS: restringir a módulos exclusivos do servidor e operações explicitamente autorizadas.
- O conector Supabase MCP acessa a produção (`nsovxlvnecapembisdbv`, organização empresarial ADSCOM). Somente consultas de leitura estão autorizadas, para análise e desenvolvimento. Escrita remota, migrations, alterações de dados, permissões, Auth ou infraestrutura exigem autorização humana específica para cada operação. Desenvolver e testar preferencialmente no Supabase local.
- Nunca colocar segredos em NEXT_PUBLIC_*, repositório, logs ou exemplos. A chave publicável não substitui RLS.
- Não compartilhar cache de dados privados entre usuários/empresas. Começar sem cache compartilhado para consultas autenticadas.
- Testar isolamento com JWTs de usuários comuns e acesso direto à API, não somente com proprietário do banco ou service_role.
- Funções SECURITY DEFINER, se necessárias para RLS, exigem revisão: schema privado não exposto, search_path fixo, nomes qualificados, grants mínimos e identidade obtida de auth.uid(). Evitar recursão nas políticas de membros/papéis.

## Forma de trabalho

Inspecionar arquivos, git status, histórico e instruções existentes antes de modificar. Explicar achados, plano e riscos antes de alterações grandes. Perguntar quando faltar uma decisão de negócio indispensável; não inventar funcionalidades.

Implementar uma etapa pequena por vez. Relatar arquivos alterados, comandos realmente disponíveis, configurações externas, testes executados e limitações. Não declarar segurança validada sem testes reais. Não criar commits, publicar, provisionar serviços ou alterar produção sem escopo autorizado.

Não implementar por antecipação Google Business Profile, avaliações completas, pagamentos/assinaturas, Meta, tráfego pago, analytics avançado, IA, CRM, automações complexas, mobile ou sistema NFC completo.

## Regras específicas da Etapa 03

- Não declarar a etapa validada antes de executar pgTAP e a suíte HTTP local com sucesso. A validação local passou em 27/09/2026; alterações posteriores em policies exigem nova validação.
- npm run test:db e npm run test:rls:api são exclusivos de ambiente local descartável. Não usar --linked nem adaptar fixtures para produção.
- O grafo RLS depende de user_global_roles retornar apenas concessões próprias; ampliar essa policy exige revisar todas as policies dependentes. Não há funções SECURITY DEFINER nesta migration.
- Clientes Supabase usam somente URL e Publishable Key de .env.local. O proxy renova cookies nas rotas /login, /app e /admin. Server Components usam o cliente em leitura; Server Actions usam writeCookies=true. A proteção de /app consulta getUser no servidor.
- Antes de aplicar migrations remotamente, explicar o destino e as mudanças; revisar histórico e dry-run. Nunca resetar o remoto.
- Login e administração mínima foram autorizados e implementados. Não avançar para recuperação de senha, cadastro Auth, convites, callbacks ou módulos de negócio sem novo escopo. Leia docs/autenticacao.md.
