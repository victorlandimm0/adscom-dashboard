# Shell do dashboard — Etapa 06

Evolução da Etapa 07: administradores recebem o link Administração e podem abrir uma empresa no Dashboard pela mesma action de seleção. O contexto e o cookie não foram substituídos. `npm run test:dashboard` agora inclui também o fluxo administrativo; consulte [administração](administracao.md). Os limites e resultados da Etapa 06 abaixo são históricos.

Implementado em 30/09/2026. O usuário confirmou na revisão da Etapa 07 seleção, persistência após refresh e revogação de acesso; veja [administração](administracao.md). Desde o incremento 3 (10/11/2026), cada placa abre `/app/nfc/[plateId]`, que mostra o destino publicado atual (modo, URL, revisão, data) e permite configurar o modo URL direta em três passos: editar o destino HTTPS → revisar (Server Action `reviewPlateDestination`, que valida com `isHttpsDestination`, lê a revisão base no servidor e gera a chave de idempotência, sem publicar) → confirmar (`publishPlateDestination`, exige `confirmation=confirm` e chama uma única vez `configurePlateDirect` de `src/lib/nfc/plate-configuration.ts`). Sucesso, replay, conflito de revisão, conflito de idempotência e proibição viram mensagens em `?status=`; resultado UNKNOWN volta à mesma revisão (mesma chave) com aviso e só é reenviado por nova confirmação do usuário, sem retentativa automática. Revisões desatualizadas não oferecem confirmação. A interface espelha a Opção A apenas para exibir o formulário (ADMIN_ADSCOM em qualquer estado; CLIENTE somente em placa ACTIVE); a decisão final é do banco. A placa precisa pertencer à empresa atual (senão 404/indisponível). Publicar não ativa a placa e nenhuma URL pública é exibida. O cadastro de placas continua exclusivo do ADMIN_ADSCOM em `/admin`. Regras de fluxo em `src/lib/nfc/plate-configuration-flow.ts` (testes em `tests/nfc-plate-configuration-flow.test.mjs`); cenários HTTP em `scripts/test-nfc-plate-configuration-http.mjs` (`npm run test:dashboard`). `tsconfig.json` passou a aceitar imports com extensão `.ts` (`allowImportingTsExtensions`, com `noEmit`) para que módulos importados entre si rodem também no `node --test`. A interface possui sidebar, cabeçalho com usuário e empresa atual, seleção simples, logout e conteúdo placeholder. Tailwind existente; nenhuma dependência, migration, policy ou funcionalidade de negócio adicionada.

## Rotas

| Rota | Título |
| --- | --- |
| `/app` | Visão geral |
| `/app/presenca` | Presença |
| `/app/avaliacoes` | Avaliações |
| `/app/nfc` | NFC |
| `/app/nfc/[plateId]` | Placa NFC (configuração do destino) |
| `/app/relatorios` | Relatórios |
| `/app/configuracoes` | Configurações |

Desde o incremento 1 da V1 NFC (10/11/2026), `/app/nfc` lista as placas da empresa atual; veja [administração](administracao.md). Desde a V12, incremento 1 (homologada em 17/11/2026), a lista é paginada no servidor (25 por página, ordem `created_at, id`), com filtros por estado e "Sem destino", busca por código público ou unidade e contagens. Tudo vem de parâmetros GET validados e é lido com o cliente da sessão (RLS). Desde a V11 (homologada em 18/11/2026) e a unificação das duas frentes (30/11/2026), a Visão geral combina o painel de estado (uma única ação contextual, que nunca publica, e contagens reais de menus, placas e destinos, com as mesmas leituras RLS das telas de NFC) com o resumo da inteligência local, que usa dados SIMULADOS e rotulados (ver "Inteligência local" abaixo). Presença, Avaliações e Relatórios formam a inteligência local; Configurações (Empresa, Unidades e Acesso) mostra dados reais em leitura. Agent e Solutions são páginas "em breve". Não há integrações; todo dado simulado é identificado como tal. A navegação é organizada em espaços (Visão geral, Inteligência, NFC, Agent e Solutions) numa navbar clara de uma linha, com empresa atual, troca de empresa em `<dialog>` e menu da conta; as seções de cada espaço aparecem como abas dentro das páginas (NFC: Placas, Menus, Pix, Wi-Fi, Métricas e Loja; fonte única em `src/lib/dashboard/spaces.ts`). Veja [identidade visual](identidade-visual.md). Há indicação da página ativa, rótulos nos campos, foco visível e atalho para o conteúdo.

## Empresa atual e autorização

`src/lib/organizations/context.ts` concentra as leituras que antes estavam em `/app`: `getUser()` confirma a identidade, `user_global_roles` consulta a concessão própria, `organization_members` lê vínculos próprios e `organizations` retorna somente empresas acessíveis pela sessão/RLS. Não usa service_role, metadata ou papel enviado pelo cliente.

A preferência é um cookie de sessão `adscom_organization`, no formato `userId:organizationId`. É HTTP-only, SameSite=Lax, Path=/app e Secure em produção. O UUID do usuário no cookie apenas impede reutilização acidental entre contas; não prova identidade. Cookie adulterado é tratado como qualquer entrada não confiável. Não contém credenciais nem substitui a sessão Auth.

- CLIENTE com uma empresa: resolução automática, sem seletor.
- CLIENTE com múltiplos vínculos: seletor somente com suas empresas; nenhuma escolha arbitrária.
- ADMIN_ADSCOM: mesmas regras de quantidade, com empresas acessíveis globalmente, sem membership artificial.
- Sem acesso: empresa atual nula e mensagem de ausência de empresa; não cria registros.
- Cookie inválido, de outra conta, inacessível ou revogado: aviso genérico; usa a única empresa permitida, se houver, ou exige nova seleção. Nunca exibe nome/UUID da empresa inacessível.
- Falha nas consultas: não resolve empresa nem mostra lista parcial; apresenta erro e mantém Sair disponível.

`selectOrganization` valida sessão, formato do UUID e presença na lista autorizada antes de gravar o cookie. Rejeição preserva a preferência anterior e volta para `/app?selection=failed`. Sucesso volta para `/app` e a renderização consulta novamente o banco. A seleção não modifica tabelas. Logout bem-sucedido apaga também esse cookie. Navegação e refresh mantêm a preferência enquanto ela continuar autorizada; reiniciar o navegador pode encerrar o cookie de sessão.

## Organização do código

O layout autenticado protege a área. O shell fica em `template.tsx`, para atualizar cabeçalho/contexto também nas navegações entre páginas. Cada página verifica o contexto no servidor: os módulos futuros pelo componente `ModulePlaceholder` e a Visão geral chamando `getOrganizationContext()` diretamente; a action também verifica por conta própria. Portanto, o layout não é a única barreira. Apenas a navegação usa Client Component, para indicar o caminho ativo.

`React.cache` deduplica consultas dentro da renderização de uma requisição; não existe cache compartilhado entre usuários ou empresas. O proxy existente preserva headers privados/no-store. Links não fazem prefetch. Futuros módulos devem consultar dados no servidor usando o contexto verificado e RLS própria; não podem confiar em nomes ou IDs do cabeçalho.

## Testes e execução

Histórico da entrega da Etapa 06 (30/09/2026); a suíte atual tem 13 testes unitários e inclui administração. Reexecução da Etapa 08 em [consolidação](consolidacao.md):

- `npm run lint`, `npm run typecheck`, `npm test` (11 testes) e `npm run build`.
- `npm run test:db`: 52 asserções pgTAP, com rollback.
- `npm run test:dashboard`: build/servidor de produção locais, teste HTTP do shell e todos os cenários da suíte `test:rls:api`. Fixtures temporárias removidas e servidor de teste encerrado.
- `git diff --check`.

`test:dashboard` reutiliza usuários/empresas e limpeza de `scripts/test-rls-api.mjs`. Só aceita Supabase em 127.0.0.1:54321 e Docker local. Cria um build com ambiente local injetado no processo e inicia a aplicação em 127.0.0.1:3106, sem alterar `.env.local`. Requer essa porta livre e nenhuma execução de dev/build concorrente. Como gera `.next` para Supabase local, execute `npm run build` novamente antes de `npm start` com outro ambiente.

O teste usa fetch nativo, cookies em memória e formulários reais das Server Actions. Verifica anônimo nas seis rotas, login, clientes A/B automáticos, adulteração de cookie e POST de seleção cruzada, seleção A/B pelo admin, refresh e navegação HTTP em todas as páginas, seleção inválida, ausência/múltiplos vínculos, revogação e logout. Confere os atributos do cookie e respostas privadas/no-store. Não substitui teste de JavaScript/hidratação ou comportamento visual de navegador.

O Docker Desktop estava inicialmente desligado; foi iniciado usando a instalação existente, sem executar migrations. A primeira tentativa de banco falhou por conexão recusada. A revisão automática inicialmente bloqueou a suíte HTTP por dúvida sobre o destino; após conferir suas travas locais, a execução foi permitida e passou. Nenhuma operação remota ocorreu nesta etapa. A validação manual remota da Etapa 05 foi informada pelo desenvolvedor e não foi repetida pelo agente.

## Menu Digital — editor (V1 NFC, incremento 08D.1)

- **Rotas:** `/app/nfc/menus` (lista e "Criar menu"), `/app/nfc/menus/{id}` (editor), `/app/nfc/menus/{id}/previa` (pré-visualização autenticada) e `/app/nfc/menus/{id}/publicar` (revisão e confirmação). Abas "Placas" e "Menus" dentro de NFC, sem novo item na navegação principal. CLIENTE vinculado e ADMIN com a empresa selecionada (Opção A). Cada action e página reaplica sessão e empresa atual; o banco revalida tudo.
- **Editor:**
  - componente de cliente com estado local;
  - campos: nome, descrição em uma linha, tema Claro/Escuro e até 10 botões (contador inclui ocultos), cada um com tipo (Site/Link, Agendamento, Cardápio), título, endereço e visibilidade;
  - ordem por Subir/Descer;
  - "Salvar rascunho" envia o conteúdo inteiro com a revisão-base e **não muda a página pública**; rascunho incompleto é salvo normalmente;
  - à direita, "Situação do rascunho salvo" mostra o que falta para publicar e quais botões não aparecerão (oculto, incompleto, inválido, destino bloqueado).
- **Conflito (PT409):** o texto digitado permanece e o alerta oferece "Abrir a versão atual em nova aba" e "Descartar minhas alterações…" com confirmação; nada é sobrescrito. Sem JavaScript, o envio nativo também preserva o texto. Com JavaScript, o envio é despachado manualmente para evitar o reinício automático de formulário do React 19, que desalinharia rádios e caixas do estado local.
- **Pré-visualização:**
  - mesmo `renderMenuPage` da página pública, com os mesmos filtros do resolver (só botões visíveis, completos, válidos e desbloqueados) e **nenhuma marca no HTML**; os avisos ficam no editor;
  - cabeçalhos `private, no-store`, `noindex` e CSP igual à pública, exceto `frame-ancestors 'self'` (e `X-Frame-Options: SAMEORIGIN`), para ser embutida no editor;
  - outra empresa recebe 404 neutro; sem sessão, `/login`.
- **Publicar:**
  - a revisão compara a versão publicada com o rascunho e lista **todas** as placas, separando "impacto potencial" de "disponível ao público após publicar" (placa ACTIVE, sem bloqueio **e** menu com botão utilizável);
  - a confirmação exige caixa marcada e envia exatamente as revisões exibidas (rascunho, publicação e alcance) com a chave de idempotência;
  - qualquer mudança desde a revisão volta com "Algo mudou…" sem publicar; resultado incerto reconfirma com a mesma chave.
- **Testes:** `scripts/test-nfc-menu-editor-http.mjs` (fluxos SSR e Server Actions, conflito entre sessões, CLIENTE B, CSRF por `Origin` de outro site recusado pelo Next com HTTP 500, pré-visualização, publicação e alcance) e `scripts/test-nfc-menu-editor-api.mjs` (leituras e equivalência).
- **Limitações:** editar exige JavaScript (Subir/Descer, adicionar e remover); sem JavaScript só o salvamento do conteúdo enviado funciona. A pré-visualização mostra o **rascunho salvo**. A associação de placas pela tela é o 08D.2 (abaixo).

## Menu Digital na placa (V1 NFC, incremento 08D.2)

Desde a V12, incremento 2 (homologado em 17/11/2026), a página da placa reúne destino publicado e escolha do próximo destino num único cartão, com a alternância "Menu Digital | Link direto" feita só com CSS. Os dois formulários continuam sempre no HTML, e o fluxo descrito abaixo não mudou. Detalhes em [identidade visual](identidade-visual.md).

- **Onde:** na página da placa `/app/nfc/{id}`, para CLIENTE em placa ACTIVE e para ADMIN com a empresa selecionada em qualquer estado (F1). Em placa não ativa, o CLIENTE continua vendo só "disponível após a ativação pela equipe ADSCOM" (F7). `/admin/empresas` segue somente leitura. Sem migration e sem nova permissão: reaproveita `public.nfc_configure_plate_menu` (MENU) e `public.nfc_configure_plate_direct` (volta ao DIRECT).
- **Selecionar → revisar → confirmar:**
  - a lista mostra somente menus **publicados** da empresa, pelo nome da **publicação vigente**, com aviso quando o rascunho tem alterações não publicadas; o menu em uso aparece desabilitado (F3);
  - "Revisar antes de usar" não altera nada: lê a revisão atual da placa no servidor e gera a chave `plate-menu-<uuid>` (`src/lib/nfc/plate-menu-flow.ts`);
  - a revisão mostra "Hoje"/"Após confirmar" e informa que a placa segue a publicação vigente e as **próximas publicações** do menu, o efeito por estado (ACTIVE: próximo acesso; PREPARED/INACTIVE: nada fica público até a ativação — F5) e, na troca, que o menu anterior deixa de ser usado;
  - a confirmação exige a caixa "Confirmo usar este menu nesta placa" (F6); sem ela, volta à mesma revisão sem chamar o banco.
- **Revisão e idempotência:** revisão vencida não oferece confirmar; PT409 informa que a configuração mudou. Resultado incerto volta à mesma revisão com a mesma chave ("Confirmar novamente"), inclusive se a placa já mudou depois: o banco reconhece a chave original **antes** de conferir a revisão (replay, sem nova configuração nem alteração de alcance); se a operação não foi gravada, a base vencida dá PT409 e nada muda. A caixa é validada no servidor: sem `confirmation=confirm`, a RPC não é chamada.
- **Recusas do banco** (mensagens sem motivo interno): PT422 menu não publicado ou sem botão utilizável em placa ativa, PT423 destinos indisponíveis por segurança, 42501 menu de outra empresa/sem permissão (F2: a disponibilidade é decidida na confirmação).
- **Volta ao DIRECT:** "Voltar para destino direto" pré-preenche o último destino direto do histórico da placa apenas como **sugestão editável** (F4); nada é restaurado sozinho e segue o fluxo revisar → confirmar do DIRECT.
- **Limitação residual:** se, depois de um resultado incerto, a placa já tiver voltado para DIRECT, a reconfirmação continua informando resultado incerto (o replay devolve a configuração atual, que não é MENU, e `classifyPlateMenuData` do 08B a trata como não conclusiva). Nada é duplicado nem alterado; basta conferir a configuração publicada. Mudar esse contrato fica para recorte futuro.
- **Testes:** `tests/nfc-plate-menu-flow.test.mjs` e `scripts/test-nfc-plate-menu-mode-http.mjs` (associação, troca com os dois alcances, recusas PT409/PT422/PT423/42501, UNKNOWN sem duplicar, volta ao DIRECT, CLIENTE em PREPARED x ADMIN, CLIENTE B, CSRF e concorrência pela tela).

## Inteligência local (26/11/2026, local, somente apresentação, dados simulados)

Primeira versão concentrada em `/app/avaliacoes`; reorganizada no mesmo dia, a pedido do usuário, em quatro páginas, cada uma dona dos seus dados (a Visão geral só resume e leva até elas).

| Rota | Conteúdo |
| --- | --- |
| `/app` | Resumo executivo em frases, "O que fazer agora" (3 prioridades + demais expansíveis), evolução da reputação (12 semanas, marcadores das placas), resumo competitivo, resultados NFC (aberturas, cliques e avaliações novas lado a lado), metas do trimestre (`#metas`) e "Disponível agora" (real, em qualquer estado) |
| `/app/avaliacoes` | Somente avaliações: nota com estrelas lima, total e distribuição clicável; filtros rápidos por estrela com contagens (combináveis: `?estrelas=2,1`); período, unidade e resposta (`?periodo=`, `?unidade=`, `?resposta=pendente|respondida`); cartões com iniciais, data relativa, comentário, resposta do proprietário e editor de resposta (Conceito, "Publicar resposta" desativado) |
| `/app/presenca` | Pesquisa × Maps (`#visibilidade`), ações no perfil (`#acoes`), termos mensais (`#termos`) e concorrentes por categoria e raio (`#concorrentes`) |
| `/app/relatorios` | Comparação entre períodos de todos os indicadores (`#comparacao`), evolução histórica por semana/mês e visualizações em meses completos (`#evolucao`), unidades lado a lado (`#unidades`) e placas NFC (`#placas`) |

- **Período:** `?periodo=7d|30d|90d|12m` (padrão 30d) em Visão geral, Presença e Relatórios.
- **Dados:** `src/lib/reviews/demo-data.ts` (semente fixa 1547, referência 25/11/2026; estabelecimento fictício "Café Exemplo", duas unidades; respostas do proprietário derivadas do id) e métricas por funções puras em `src/lib/reviews/insights.ts` (`tests/reviews-insights.test.mjs`). Nada é lido do banco nem do Google; Placas NFC e Menu Digital reais não são afetados.
- **Estados:** `?estado=desconectado|carregando|vazio|erro` pelo seletor "Pré-visualizar estado"; sem parâmetro, demonstração com faixa "Simulação" fixa e selos por bloco (Simulação, Conceito, Sujeito a contrato Google). A chave única `DEFAULT_VIEW_STATE` em `src/app/(cliente)/app/_inteligencia/frame.tsx` deve passar a "desconectado" em produção enquanto não houver conexão real. `loading.tsx`/`error.tsx` em Avaliações, Presença e Relatórios.
- **Regras de conteúdo:** cliques em "Avaliar no Google" nunca somados a avaliações nem expressos como conversão; concorrência é comparação ilustrativa, nunca ranking do Google; responder, editar metas e conectar o perfil são conceitos.
- **Código:** peças compartilhadas em `src/app/(cliente)/app/_inteligencia/` (`frame`, `states`, `parts`, `overview`, `reviews-board`, `performance`, `competition`, `comparison`, `reputation`, `growth`, `interactive-charts`, `competitor-map`); primitivas em `src/components/ui/charts.tsx` e `simulation.tsx`; `Tabs` com `scrollable` (padrão inalterado). Especificação e plano em `docs/superpowers/`.
- **Pendências:** integração real (Perfil da Empresa, API de lugares) sujeita a contrato e aprovação de API; contagem de toques nas placas depende de eventos (fora do escopo do NFC); metas personalizadas exigem persistência.

## Conferência visual manual e limites

1. Com contas de desenvolvimento já configuradas, entrar como cliente de empresa única: conferir nome, ausência de seletor e Sair.
2. Entrar como admin/múltiplos vínculos: selecionar A, clicar Aplicar, navegar pelos links, recarregar e repetir com B. Confirmar cabeçalho atualizado e item ativo, inclusive ao voltar/avançar no navegador.
3. Conferir telas de ausência de empresa, seleção inválida e falha de carregamento; o roteiro de fixtures locais está em autenticacao.md.
4. Conferir larguras de aproximadamente 1440 e 390 px, nomes/e-mails longos, zoom e navegação por teclado; verificar ausência de rolagem horizontal e foco visível.
5. Conferir logout pelo navegador e novo login com outra conta. Em produção, usar HTTPS para os cookies Secure.

O agente não repetiu inspeção visual/hidratação nesta consolidação. A revisão funcional de navegador foi informada pelo usuário; dimensões de tela, zoom e acessibilidade acima continuam como roteiro de regressão, sem confirmação específica. A lista mantém o limite de resposta do Supabase, como na Etapa 05; paginação não foi implementada. Trocar de empresa retorna à Visão geral. A Etapa 07 adicionou painel administrativo e cadastro de empresas. Cadastro Auth, convites e módulos de negócio continuam futuros.

## Cabeçalhos de segurança (01/12/2026)

`next.config.ts` aplica a todas as páginas, **exceto** `/p/*` (as respostas públicas definem os próprios, com CSP), os ativos estáticos e a prévia do editor: `X-Frame-Options: DENY` com `Content-Security-Policy: frame-ancestors 'none'` (o painel, o login e o admin não podem ser embutidos em outro site), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` sem câmera, microfone, geolocalização e pagamento, e `Strict-Transport-Security: max-age=31536000` (sem `preload` nem `includeSubDomains`, para não assumir compromissos irreversíveis). A prévia do editor (`/app/nfc/menus/{id}/previa`) fica de fora, de forma exata, porque o próprio site a embute num iframe e ela define `X-Frame-Options: SAMEORIGIN`. Cobertura em `tests/security-headers.test.mjs`.

Pendente: **CSP completa** com `nonce` nas páginas autenticadas e na página comercial. Hoje só `frame-ancestors` está restringido nelas; uma CSP estrita exige gerar um `nonce` por requisição no `proxy.ts` e revisar os scripts embutidos do Next, e não foi feita sem poder testar o navegador.
