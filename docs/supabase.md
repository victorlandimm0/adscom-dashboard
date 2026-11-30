# Etapa 03 — operação e validação da fundação de dados

## V1 NFC — incremento 08D.1: leituras de segurança do editor do Menu Digital (12/11/2026)

Nova migration `20261118000100_nfc_menu_editor_reads.sql`, aplicada **somente no ambiente local**; pendente no remoto junto com as dos incrementos 1–08C. Só leituras; nenhuma escrita nova.

- **`public.nfc_menu_draft_status(menu_id)`**: wrapper INVOKER STABLE que chama o corpo DEFINER STABLE de `nfc_menu_owner`, com `search_path` fixo. Devolve, numa **única visão do banco**, as revisões (`draftRevision`, `publicationRevision`, `scopeRevision`), `currentPublicationId` e o **rascunho completo** (inclusive incompleto). Cada botão traz `destinationBlocked` (booleano). Sem permissão nova: o dono dos menus já lia o rascunho e a parte mínima dos bloqueios de destino.
- **`public.nfc_menu_scope(menu_id)`**: wrapper INVOKER STABLE que chama o corpo DEFINER STABLE de `nfc_configuration_owner`. Devolve `scopeRevision` e, na mesma visão, **todas** as placas cuja configuração vigente aponta para o menu (PREPARED, ACTIVE, INACTIVE e bloqueadas): `plateId`, `publicCode`, `status`, `locationId`, `plateBlocked` e `activeAndUnblocked`.
  - `activeAndUnblocked` descreve **só a placa**. A disponibilidade pública depende também de o menu ter botão utilizável, o que a aplicação avalia a partir do rascunho.
  - **Única ampliação:** o dono de configuração lê `plate_id` dos bloqueios de PLACA da organização que o chamador gerencia (nova policy). Continua sem motivo, autoria, datas, chaves ou identificadores.
- **Autorização:** usuário identificado e menu de organização que o chamador pode gerir **agora**; vínculo e papel são consultados no banco a cada chamada, então a revogação nega com o mesmo JWT. Menu inexistente ou de outra organização: 42501 igual. Só `authenticated` executa (sem `PUBLIC`, `anon`, `service_role` ou resolver).
- **O CLIENTE continua sem acesso direto a `nfc_security_blocks`** (a única policy de `authenticated` é a de ADMIN). As respostas nunca contêm motivo, autoria ou identificador de bloqueio.
- O `009` foi ajustado: `plate_id` saiu da lista de colunas proibidas ao dono de configuração, exatamente a ampliação aprovada.

Validação local: pgTAP 1242/1242 (14 arquivos, 66 novos em `014_nfc_menu_editor_reads.test.sql`); equivalência por JWT real entre os impedimentos calculados pela aplicação e a regra de publicação do banco em 7 cenários.

## V1 NFC — incremento 08C: resolver e página pública do Menu Digital (12/11/2026)

Nova migration `20261117000100_nfc_menu_public_resolver.sql`, aplicada por `npm run db:migrate` **somente no ambiente local**; pendente no remoto junto com as dos incrementos 1–08B.

- **Entrada única**: `/p/{codigo}` (mesmo Route Handler, GET/HEAD). Não existe rota de menu; a query string é ignorada (`?menu=…&preview=true` não muda nada).
- **Resolver (C1)**: `resolve_plate` continua STABLE, DEFINER de `nfc_resolver_owner` e executado só por `nfc_resolver_executor`. O ramo **DIRECT é idêntico ao do incremento 7**. No ramo MENU:
  - lê somente a publicação **vigente** (ponteiro e revisão) do menu da **mesma organização** da placa;
  - devolve `{"kind":"MENU","menu":{name, description, theme, buttons:[{type,title,url}]}}`, sem identificadores, revisões, posições, ocultos ou autoria;
  - inclui só os botões visíveis, dos tipos implementados, com destino HTTPS válido, host não público e **sem bloqueio aberto agora**;
  - sem botão utilizável, devolve indisponível (404 neutro, corpo idêntico).

  Tudo numa única visão do banco: uma publicação concorrente aparece inteira, a antiga ou a nova. **Bloqueios nunca alteram a publicação**; só filtram o que aparece em cada acesso, e o desbloqueio restaura o botão sem republicar.
- **Permissões mínimas (C2)**: o dono do resolver lê, por coluna, apenas:
  - `menu_id` nas configurações;
  - `id, organization_id, current_publication_id, publication_revision` em menus;
  - cabeçalho da publicação (`id, organization_id, menu_id, revision, display_name, description, theme`);
  - botões da publicação.

  Por RLS, só alcança menus de placas ACTIVE, **somente a publicação apontada** e **somente botões visíveis**. Nada de rascunhos, histórico, autoria, chaves, hashes ou alcance. O executor continua sem tabelas e só executa `resolve_plate`.
- **C4, três camadas**:
  1. **Trigger** (estrutural): placa ACTIVE em MENU aponta para menu com publicação vigente. Substitui a barreira temporária do 08B e não avalia bloqueios.
  2. **RPCs**: ativação, reativação e troca para MENU em placa ACTIVE exigem, **no instante da confirmação**, pelo menos 1 botão visível, válido e desbloqueado (`menu_public_state`: PT422 se nenhum for válido, PT423 se todos estiverem bloqueados).
  3. **Resolver**: verificação dinâmica em cada acesso.

  Um bloqueio posterior à ativação é permitido e passa a valer no acesso seguinte (página neutra se não sobrar botão).
- **Troca de modo (C3)**: `nfc_configure_plate_menu` passa a aceitar placa ACTIVE para CLIENTE vinculado (Opção A) e ADMIN, com a pré-condição acima. Placas não ativas continuam exclusivas de ADMIN. Mesma assinatura de idempotência; DIRECT inalterado.
- **Impacto de bloqueios (C9)**: `block_destination` (mesmo contrato e mesmos códigos) conta uma vez cada placa da organização, em **qualquer estado**, cuja configuração vigente é DIRECT com a URL **ou** MENU cuja publicação vigente tem botão **visível** com a URL. Ocultos e publicações antigas não contam; outras organizações também não. Registros já gravados (`affected_plates_at_apply`) são imutáveis: episódios anteriores ao 08C refletem a regra antiga (só DIRECT). A tela do ADMIN separa "Placas afetadas no bloqueio (registro histórico)" de "Placas com este destino agora (direto e Menu Digital)".
- **Página pública (C5–C7, C10–C12)**:
  - HTML gerado no servidor com escape de texto e de atributos, **sem JavaScript**, sem imagens nem recursos externos;
  - identidade neutra (inicial do nome em círculo), nome, descrição, botões arredondados com ícone SVG ADSCOM embutido, título e seta, rodapé `Powered by ADSCOM`;
  - tema claro ou escuro definido pela publicação;
  - links na mesma aba com `rel="noopener noreferrer nofollow"` e `referrerpolicy="no-referrer"`;
  - 200 com `no-store`, `no-referrer`, `noindex, nofollow`, `nosniff` e CSP `default-src 'none'; style-src 'sha256-…'; img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
  - HEAD com os mesmos cabeçalhos e sem corpo; sem cookies;
  - resposta do banco fora do contrato resulta em 503 neutro (C8).
- **Concorrência observada** (transação segurada × API, `scripts/test-nfc-menu-resolver-api.mjs`):
  - Bloqueio × ativação, ativação × bloqueio, reativação × bloqueio e troca para MENU × bloqueio: a transação segurada recebeu **40001 no commit** e a operação pela API confirmou antes. Nenhum 40001 do PostgREST apareceu nos logs. Os desfechos são coerentes: transição se e somente se ACTIVE, e placa ativa com o único destino bloqueado mostra a página neutra.
  - Associação segurada × publicação pela API: a API esperou a trava do menu, recebeu **40001**, e o **PostgREST repetiu a transação** (comprovado pelos logs: 40001 seguido de PT409 no mesmo processo). Resultado `REVISION_CONFLICT`, sem publicação nova.
  - Publicação segurada × 6 resoluções simultâneas: versão anterior inteira durante a transação e nova inteira após o commit, nunca mistura.
- **Telas**: o aviso "página pública ainda não disponível" foi removido. A revisão de ativação mostra o menu, e o detalhe da placa explica que destinos bloqueados são omitidos a cada acesso. Não há editor nem formulário de associação (08D).

Validação local: pgTAP 1177/1177 (13 arquivos, 102 novos em `013_nfc_menu_public_resolver.test.sql`; `011` e `012` atualizados ao contrato do 08C), 71/71 unitários, lint, TypeScript, build, `npm run test:rls:api` e `npm run test:dashboard` (152 PASS). Revisão visual da página em desktop e celular, temas claro e escuro, foco por teclado e console sem erros, com dados temporários locais removidos ao final.

**Limitações e riscos residuais**:
- Uma página entregue antes de um bloqueio mantém o link até ser recarregada: os botões apontam direto ao destino, sem coletor de cliques.
- Identidade: a página pública ainda não exibe imagens. As decisões de capa e foto de perfil foram consolidadas em 19/11/2026 ([produto](nfc-produto.md#identidade-visual-do-menu-capa-e-foto-de-perfil)) e exigirão revisar esta CSP e o mínimo publicável; nada disso foi implementado.
- Sem logo (08E) e sem os demais tipos: Google, WhatsApp, Instagram, Localização e Telefone ficam fora da página até seus incrementos (falha fechada).
- O teste de concorrência usa um pool de no máximo 3 conexões porque o executor tem `CONNECTION LIMIT 5` (H6). Uma tentativa com 6 conexões recebeu 53300, como projetado.
- Continuam valendo as condições de produção do incremento 7 (rate limiting, domínio e hosts reais, pooler e TLS, senha do executor por operação autorizada).

## V1 NFC — incremento 08B: associação entre placas e menus (12/11/2026)

Nova migration `20261116000100_nfc_plate_menu_association.sql`, aplicada por `npm run db:migrate` **somente no ambiente local**; pendente no remoto junto com as dos incrementos 1–08A. Resolver público inalterado.

- **Modelo (N4/N8)**: `nfc_plate_configurations` ganha `menu_id` e aceita `mode = 'MENU'`. Exclusividade no banco: DIRECT exige URL e nenhum menu; MENU exige menu e nenhuma URL. FK composta `(organization_id, menu_id)` → `nfc_menus`, então nenhuma placa aponta para menu de outra empresa. A configuração continua imutável, com unidade histórica, e a placa segue a **publicação vigente** do menu (sem fixar publicação). O vínculo atual é derivado da configuração vigente, sem tabela paralela. Desassociar significa publicar um destino DIRECT.
- **Associação**: `public.nfc_configure_plate_menu(plate_id, base_revision, menu_id, idempotency_key)`, wrapper INVOKER `SERIALIZABLE` → corpo DEFINER de `nfc_configuration_owner`. Exige ADMIN (42501 para os demais), placa PREPARED ou INACTIVE (PT422 em ACTIVE — N1) e menu da mesma empresa já publicado (PT422 se não publicado; 42501 uniforme se inexistente ou de outra empresa — N2). Revisão esperada da placa (PT409) e idempotência por chave global com assinatura própria (`nfc-plate-menu-configuration-v1`; 23505 para outra intenção ou uso cruzado com DIRECT).
- **DIRECT preservado**: `configure_plate_direct` mantém contrato, regras e assinatura de idempotência **v1** (provado no pgTAP pelo hash). Única mudança: ao sair de MENU, incrementa o alcance do menu anterior na mesma transação. A resposta passa a incluir `menuId` (nulo em DIRECT).
- **Alcance (N3)**: `nfc_menus.scope_revision` é monotônica (a guarda do menu impede regressão) e incrementada atomicamente ao associar, desassociar ou trocar. Na troca, os dois menus mudam juntos; reassociar ao mesmo menu não altera o alcance. `nfc_publish_menu(menu_id, base_draft_revision, base_publication_revision, base_scope_revision, idempotency_key)` recusa alcance desatualizado com PT409. A publicação grava o alcance confirmado (`nfc_menu_publications.scope_revision`) e usa assinatura de idempotência v2. A assinatura do 08A, só local, foi substituída.
- **Confirmação de todas as placas afetadas**: o banco garante agora o **controle de revisão** — a publicação só confirma se o conjunto de placas associadas for exatamente o revisado. A **apresentação e o aceite visual** da lista (inclusive PREPARED, INACTIVE e bloqueadas, com disponibilidade) ficam para o editor (08D). Acesso proposto, sem nova interface: a sessão lê `nfc_menus.scope_revision` e depois as placas cuja configuração vigente aponta para o menu (RLS de CLIENTE/ADMIN). Ler a revisão **antes** da lista é seguro: qualquer mudança intermediária torna a revisão lida desatualizada e a publicação falha com PT409, nunca o contrário. Uma RPC de leitura em um único snapshot (INVOKER, sob RLS) pode substituir esse passo no 08D. A situação de bloqueio de placa hoje só é legível por ADMIN.
- **Ordem de travas**: placa → menus (id crescente). A publicação trava só o menu; bloqueios não travam menus. Concorrência real sem deadlock; os perdedores recebem PT409, nunca 40001 manual.
- **N1 — MENU somente administrativo até o 08C**: a ativação e a reativação já exigiam DIRECT (PT422). O trigger `nfc_plates_menu_not_public` (INVOKER, falha fechada) recusa **qualquer** alteração de estado ou ponteiro que resulte em placa ACTIVE com configuração vigente em MENU, inclusive DML direto de papéis técnicos e do proprietário. **Limites**: o proprietário das tabelas (`postgres`, com BYPASSRLS) pode desabilitar o trigger ou alterar dados manualmente — isso não é fluxo normal e exige autorização. Mesmo nesse pior caso, forçado nos testes, o resolver continua neutro (404), porque só DIRECT redireciona.
- **Privilégios (N5)**: `nfc_configuration_owner` recebe somente leitura de `id`, `organization_id`, `current_publication_id`, `publication_revision` e `scope_revision` em `nfc_menus`; alteração somente de `scope_revision`; EXECUTE em `is_menu_text`, porque o PostgreSQL reavalia os CHECKs da linha ao alterar o alcance. `nfc_menu_owner` continua sem placas ou configurações. Resolver, anon e `service_role` não leem menus nem `menu_id`. `nfc_lifecycle_owner` já lia a configuração inteira (grant de tabela do incremento 4) e não lê menus.
- **Telas (N6, somente leitura)**: `/admin/empresas/[id]`, `/app/nfc` e `/app/nfc/[plateId]` exibem “Menu Digital — {nome}” e o aviso de que a página pública ainda não existe. A ativação e a reativação ficam indisponíveis com explicação; o ADMIN ainda pode publicar DIRECT para desassociar. Não há formulário de associação nem editor. Revisão visual feita no navegador com contas e dados temporários locais, removidos ao final.
- **Bloqueios de destino (N7)**: a contagem de placas afetadas (`affected_plates_at_apply`) e o impacto exibido ao ADMIN continuam considerando só DIRECT até o 08C.

Validação local: pgTAP 1086/1086 (12 arquivos, 110 novos em `012_nfc_plate_menu_association.test.sql`), 66/66 unitários, lint, TypeScript, build, `npm run test:rls:api` e `npm run test:dashboard` (151 PASS). Inclui concorrência real por HTTP: 4 associações simultâneas da mesma placa; 3 placas simultâneas no mesmo menu; associação × publicação; troca × publicação dos dois menus; desassociação × publicação; resposta perdida reconciliada; quatro repetições simultâneas com a mesma chave de associação e de desassociação (alcance +1 uma única vez); revogação de ADMIN com o mesmo JWT. Publicação com alcance desatualizado (PT409) não cria publicação, não registra a chave e não move o ponteiro (pgTAP e transação real).

**Limitações**: repetir um DIRECT antigo, com a mesma chave, quando a placa já está em MENU é reconhecido pelo banco (`IDEMPOTENT_REPLAY`). Nada muda: placa, configurações, revisões, alcance, publicações e histórico de transições permanecem iguais, comprovado em pgTAP e por HTTP. A resposta identifica a configuração DIRECT original e informa a configuração **atual** (MENU). O módulo `configurePlateDirect` classifica esse caso como `UNKNOWN`, porque não pode exibir um menu como destino; a tela pede para recarregar e mostra o estado real. É uma limitação **apenas de apresentação**, sem efeito em dados. As rotinas de limpeza dos testes desligam triggers só em transações locais de fixtures.

## V1 NFC — incremento 08A: fundação de dados do Menu Digital Inteligente (11/11/2026)

Nova migration `20261115000100_nfc_menus_foundation.sql`, aplicada por `npm run db:migrate` **somente no ambiente local**; pendente no remoto junto com as dos incrementos 1–7. Sem interface, sem alteração de placas, configurações, resolver, Storage ou `config.toml`.

- **Modelo (P1/Q4.2)**: `nfc_menus` (identidade, tenant, campos do **rascunho** e ponteiro composto para a publicação vigente), `nfc_menu_draft_buttons` (rascunho mutável), `nfc_menu_publications` e `nfc_menu_publication_buttons` (cópias completas e **imutáveis**, inclusive botões ocultos; o público verá só os visíveis no 08C). Tenant obrigatório e FKs compostas em todas as relações; nenhum JSON livre armazenado (o JSON da RPC é só transporte).
- **Invariantes no banco**: posições 1–10 únicas por menu/publicação (ocultos e Google contam; o 11º botão é estruturalmente impossível); no máximo um `GOOGLE_REVIEW`, visível somente na posição 1; título apenas nos tipos de título configurável; tema `LIGHT`/`DARK`; sem exclusão de menus (M9); tenant, identidade e autoria imutáveis; revisões não regridem; publicação e botões publicados não aceitam UPDATE/DELETE (nem do proprietário); no commit, cada publicação é a vigente ou tem sucessora imediata, tem exatamente `button_count` botões e pelo menos um visível.
- **Catálogo (M3)**: os 8 tipos estão previstos na estrutura; as funções aceitam somente `WEBSITE`, `SCHEDULING` e `FOOD_MENU` (HTTPS pelo mesmo validador das configurações, H7/H8 incluídos). Google e os demais tipos são recusados (22023) até seus incrementos.
- **Texto**: nome 1–80, descrição 0–160 (linha única, D1) e título 1–40, contados em **pontos de código** Unicode em forma **NFC**; recusa controles, quebras de linha, controles/marcas bidirecionais, invisíveis de disfarce (U+200B, U+2060–2064, U+FEFF) e espaços nas pontas; U+200C/U+200D aceitos. Regra única `nfc_private.is_menu_text` (CHECKs e funções) e espelho em `src/lib/nfc/menu-text.ts`, com equivalência TS × PostgreSQL testada (710 textos: veredito, contagem e NFC). O servidor normaliza para NFC antes de enviar.
- **Operações** (wrappers INVOKER `SERIALIZABLE` → corpos DEFINER de `nfc_menu_owner`): `nfc_create_menu(organization_id, idempotency_key)`; `nfc_save_menu_draft(menu_id, base_revision, content)` — substituição **completa e atômica** do rascunho com revisão esperada, validando o formato e aceitando rascunho incompleto (D3); `nfc_publish_menu(menu_id, base_draft_revision, base_publication_revision, idempotency_key)` — revalidação **integral**, cópia imutável e troca do ponteiro na mesma transação. Códigos: 42501, 22023, 23505 (idempotência), PT409 (revisão), PT422 (não publicável), PT423 (destino visível bloqueado), 55000; nunca 40001 manual.
- **Bloqueios (D2/M7)**: todos os botões configurados precisam ser válidos para publicar; destino bloqueado na organização impede publicar botão **visível**; oculto bloqueado é publicado oculto e só pode ficar visível por nova publicação, que repete a verificação. A publicação nunca é alterada por bloqueio posterior: a revalidação na resolução pública fica para o 08C. O cliente recebe apenas `DESTINATION_BLOCKED`, sem motivo, autoria ou identificador.
- **Privilégios (M5)**: `nfc_menu_owner` (NOLOGIN, sem BYPASSRLS, sem tabelas, ninguém herda/assume) só alcança as tabelas de menu (publicações somente INSERT), leitura mínima de bloqueios de destino e as próprias linhas de vínculo/papel do chamador; nenhum acesso a placas, configurações, unidades, canais ou organizações. `authenticated` só lê (CLIENTE vinculado ou ADMIN, por RLS); nenhuma escrita direta. `anon`, `service_role`, resolver e demais donos técnicos não têm acesso. Autorização no banco a cada chamada (Opção A; ADMIN global incluído): revogação do vínculo nega com o mesmo JWT.
- **Autoria (opção B)**: `created_by` do menu (criador, imutável); `updated_at/updated_by` = última alteração do registro (rascunho ou ponteiro, exigida pela RLS do dono); `draft_updated_at/draft_updated_by` = último editor do **rascunho**, alterados só na criação e no salvamento; cada publicação guarda o publicador (`created_by`) e a cópia imutável de `draft_updated_*` do rascunho publicado. Testado com três usuários (criar, salvar e publicar por pessoas diferentes).
- **Retentativas**: criação e publicação são idempotentes por chave (`23505` para outra intenção ou outro autor); salvar rascunho não tem chave — após resposta incerta, recarregar o menu (reenvio com a base antiga recebe PT409).

Validação local: 977/977 pgTAP (11 arquivos, 200 novos em `011_nfc_menus.test.sql`), 62/62 unitários, lint, TypeScript, build, `npm run test:rls:api` e `npm run test:dashboard`, incluindo concorrência real por HTTP (criações com a mesma chave, 4 salvamentos e 4 publicações simultâneos, salvar × publicar em 3 rodadas, resposta perdida reconciliada) e revogação de CLIENTE e ADMIN com o mesmo JWT. Bug encontrado e corrigido durante os testes: a publicação por usuário diferente do último editor violava a RLS do dono (`updated_by`).

**Limitações conhecidas do 08A**: equivalência Unicode depende das versões de Unicode do Node e do PostgreSQL (caracteres atribuídos em versões mais novas podem normalizar de forma diferente; o banco é a autoridade); sem ícones (derivados do tipo até a biblioteca ADSCOM), sem origem em canal (Q1/08F), sem alcance/placas (08B), sem página pública (08C) e sem logo (08E, Storage desativado localmente).

## V1 NFC — incremento 7: resolver público NFC/QR (11/11/2026)

Nova migration `20261114000100_nfc_public_resolver.sql`, aplicada por `npm run db:migrate` **somente no ambiente local**; pendente no remoto junto com as dos incrementos 1, 2, 4, 5 e 6. Rota pública `/p/{codigo}` (H1), Route Handler `src/app/p/[code]/route.ts` (GET/HEAD), fora do proxy autenticado.

- **H2 — identidade dedicada (P4)**: o servidor conecta ao PostgreSQL com `NFC_RESOLVER_DATABASE_URL` (somente servidor) como `nfc_resolver_executor`, que só tem USAGE em `nfc_private` e EXECUTE em `nfc_private.resolve_plate(text)` — sem acesso a tabelas, sem outras funções NFC, sem escrita, não é membro de papéis. O corpo é SECURITY DEFINER, STABLE (uma visão consistente), `search_path` fixo, de `nfc_resolver_owner` (NOLOGIN, sem BYPASSRLS, sem tabelas), que lê **somente colunas necessárias** e, por RLS, **somente** placas ACTIVE, a configuração **vigente** delas e bloqueios **abertos** (sem histórico, motivos, autores, chaves, organizações ou unidades). `anon`, `authenticated` e `service_role` não executam o resolver; ele não é exposto pela Data API. O módulo `src/lib/nfc/public-resolver.ts` (pool `pg` sob demanda) consulta `current_user` junto com a decisão e **recusa credencial privilegiada** (503).
- **Senha do executor**: a migration cria o papel **sem senha** (login impossível). Localmente, o harness define uma senha aleatória por execução e a remove (`PASSWORD NULL`) ao final. No remoto, a senha exigirá operação autorizada, guardada apenas no servidor.
- **Decisão** (H9): `{"kind":"REDIRECT","url"}` ou `{"kind":"UNAVAILABLE"}`; modos diferentes de `DIRECT` resultam em indisponibilidade (o menu acrescentará outro `kind`). Verifica: formato do código; placa existente e ACTIVE; sem bloqueio de placa; configuração vigente coerente (ponteiro, revisão, placa e organização); modo DIRECT; `is_https_destination`; host não configurado como público; sem bloqueio do destino na organização da placa. As mesmas condições dos helpers administrativos (pgTAP compara).
- **H3/H4/H5 — respostas**: 302 com `Location` da configuração vigente; **404 neutro com corpo idêntico** para qualquer indisponibilidade (inexistente, malformado, PREPARED, INACTIVE, sem configuração, bloqueios, destino inválido, modo não implementado); **503** com `Retry-After: 30` para falha de infraestrutura (executor ausente, senha errada, credencial privilegiada, limite de conexões, timeout). Sempre `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow`, `X-Content-Type-Options: nosniff`; páginas de indisponibilidade com CSP `default-src 'none'` e estilo por hash, sem scripts nem recursos externos. Sem cookies; query string ignorada; sem logs de código, URL ou erro; nenhum fetch, HEAD ou DNS ao destino.
- **H6 — limites**: papel com `CONNECTION LIMIT 5`, `statement_timeout = 1s`, `idle_in_transaction_session_timeout = 5s` e transações somente leitura por padrão; pool `max: 5`, `connectionTimeoutMillis: 2000`, `query_timeout: 1500`, `idleTimeoutMillis: 10000`.
- **H7 — hosts públicos**: `nfc_private.public_hosts` (privada, **vazia**, sem interface; alterações somente por migration ou operação expressamente autorizada; host canônico, comparação exata, sem inferir subdomínios). Com host configurado, destino direto para ele é recusado na publicação (22023), na ativação (PT422) e na resolução (indisponível). Testado localmente com host fictício, removido ao final.
- **H8 — sufixos reservados**: o validador (banco e TypeScript, mesmo contrato; diferencial em 1.576 URLs) recusa `.test`, `.example`, `.alt` e `.arpa` como **último** rótulo; rótulos intermediários continuam permitidos. A migration aborta inteira (`H8: ...`) se configurações ou bloqueios existentes ficarem inválidos (provado localmente com `https://loja.test/`: nenhuma alteração; depois aplicada sem a fixture). Risco residual aceito **somente para esta etapa local**: nomes públicos que resolvem para endereços privados (sem DNS não há como detectar). O resolver não acessa o destino, portanto não há SSRF no servidor; o risco residual é do navegador do visitante.
- **H10**: sem métricas nem gravação de eventos; o ponto de extensão é o Route Handler.

### Condições obrigatórias antes da produção

1. **Rate limiting** por cliente e global (depende do proxy confiável da hospedagem), com testes na infraestrutura real.
2. **Domínio público** definido e **hosts reais** em `nfc_private.public_hosts`, com prevenção completa de ciclos.
3. **Verificação do pooler hospedado** (Supavisor em modo transação com papel próprio), **TLS** com verificação (`sslmode=verify-full` e CA), IPv4/IPv6 e restrições de rede, sem credenciais remotas configuradas nesta etapa.
4. Senha do executor por operação autorizada; migrations remotas dos incrementos 1–7; endurecimento de `service_role`/`postgres`.
5. Decisão sobre nomes públicos que resolvem para IPs privados (DNS).

Validação local: 777/777 pgTAP (10 arquivos, 103 novos em `010_nfc_public_resolver.test.sql`), 56/56 unitários, lint, TypeScript, build, `npm run test:rls:api` e `npm run test:dashboard` (135 PASS: conexão real do executor, limites, Data API, e 6 cenários HTTP do resolver com servidores alternativos para 503).

## V1 NFC — incremento 6: bloqueios de segurança de destinos (11/11/2026)

Nova migration `20261113000100_nfc_destination_security_blocks.sql`, aplicada por `npm run db:migrate` **somente no ambiente local**; pendente no remoto junto com as dos incrementos 1, 2, 4 e 5. Aditiva; substitui somente corpos de funções existentes (mesmas assinaturas e ACLs): `is_https_destination` (F3), `configure_plate_direct` (F5), `activate_plate` (PT423 de destino) e o trigger `guard_security_block`.

- **F1 — identidade**: a própria URL canônica, comparada **exatamente**. O ADMIN digita a URL e ela passa pelo mesmo validador da publicação; nada é "corrigido". Variações (outro caminho, parâmetro, barra final) são destinos diferentes; bloqueio por domínio não existe (F4).
- **F3 — validador endurecido**, idêntico no banco e na aplicação: recusa também caracteres não reservados codificados (`%30`–`%39`, `%41`–`%5A`, `%61`–`%7A`, `%2D`, `%2E`, `%5F`, `%7E`), equivalentes ao literal pela RFC 3986. A migration **aborta inteira**, com mensagem `F3: N configuracao(oes)...`, se alguma configuração existente deixar de ser válida (provado localmente com uma fixture `/%61`: nenhuma alteração; depois aplicada sem a fixture). `postgres` recebeu EXECUTE nesse validador puro para essa verificação e para os testes. Teste diferencial TypeScript × PostgreSQL com 1.566 URLs (as 256 codificações, maiúsculas e minúsculas, em caminho e query, mais os casos anteriores).
- **F2 — modelo**: `nfc_security_blocks` ganha `destination_url` e `affected_plates_at_apply`; CHECK de alvo exclusivo (`PLATE`: placa, sem URL/contagem; `DESTINATION`: URL e contagem não nulas, sem placa); barreira estrutural da URL; FK própria para `organizations`; índice único parcial `nfc_security_blocks_open_destination_key` (um bloqueio aberto por organização e URL; a mesma URL em outra organização é independente). O trigger de guarda passou a proteger também URL e contagem. RPCs `public.nfc_block_destination(organization_id, destination_url, idempotency_key, reason)` e `public.nfc_unblock_destination(organization_id, expected_block_id, idempotency_key, reason)`, wrappers INVOKER `serializable` sobre corpos DEFINER de `nfc_lifecycle_owner` (F8). Códigos: 42501 (inclui organização inexistente), 22023, 23505, PT409, 55000. Hash de idempotência: usuário, organização, operação, URL ou episódio esperado, motivo normalizado e chave.
- **F6 — impacto**: `affected_plates_at_apply` grava, na aplicação, as placas **da organização** com aquele destino vigente; imutável pelo trigger. A interface mostra também as placas afetadas agora.
- **F5 — publicação**: `configure_plate_direct` recusa com **PT423**, dentro da transação, publicar destino bloqueado (CLIENTE ou ADMIN, inclusive por chamada direta). Replay de publicação anterior devolve o resultado original. `nfc_configuration_owner` recebeu **somente SELECT por coluna** (`organization_id`, `target_type`, `destination_url`, `released_at`) e policy `target_type = 'DESTINATION' and can_manage(organization_id)`: sem acesso a motivos, autoria, datas ou chaves; helper `nfc_private.configuration_destination_blocked` (INVOKER, fail-closed). O CLIENTE vê apenas "Destino indisponível por segurança.".
- **Ativação/reativação**: `activate_plate` recusa com PT423 placa bloqueada **ou** destino vigente bloqueado (marcador de lacuna removido). Estados e revisões nunca são alterados por bloqueios.
- **Resolver futuro**: `nfc_private.destination_has_open_block(organization_id, url)` é o contrato de referência (fail-closed fora de contexto ADMIN; sem EXECUTE para authenticated, anon ou service_role). O resolver precisará de caminho próprio revisado, apenas leitura e sem motivos.
- **Concorrência**: o bloqueio de destino não trava placas; publicação e ativação travam a placa e leem bloqueios em `serializable`. Provado com transações seguradas: conflitos reais 40001 entre bloqueio e publicação; a ordem de confirmação decide e nunca há publicação após bloqueio efetivado (se ambos confirmam, o bloqueio foi serializado depois e contou a placa); seis bloqueios simultâneos resultam em um aberto; desbloqueio concorrente sem estado inconsistente.
- **F9 — pendência UNKNOWN**: mesma criptografia AES-256-GCM; o tamanho do **valor cifrado** é verificado após a cifragem com limite de 3.800 caracteres. Acima dele (por exemplo, URL de 2.048 com motivo em emojis), nada é gravado nem truncado: a tela orienta a reconciliação manual (`block-unknown-manual`); uma nova tentativa com outra chave nunca duplica (PT409). Sem chave configurada, o mesmo caminho manual é usado (antes, nesse caso, a tela de placas exibia a mensagem genérica de UNKNOWN).

Validação local: 674/674 pgTAP (9 arquivos, 121 novos em `009_nfc_destination_blocks.test.sql`; 007 atualizado), 50/50 unitários, lint, TypeScript, build, `npm run test:rls:api` e `npm run test:dashboard` (123 PASS: 7 cenários de API/concorrência e 6 de interface novos). Fora deste incremento: bloqueio por domínio, resolver público, menus e métricas; endurecimento de `service_role`/`postgres` e da integridade estado ↔ histórico continua separado.

## V1 NFC — incremento 5: bloqueios de segurança de placas (10/11/2026)

Nova migration `20261112000100_nfc_plate_security_blocks.sql`, aplicada por `npm run db:migrate` **somente no ambiente local**; pendente no remoto junto com as dos incrementos 1, 2 e 4. Aditiva: a única substituição é o corpo de `nfc_private.activate_plate` (mesma assinatura, códigos e contratos do incremento 4, acrescida da verificação de bloqueio e do PT423).

- **Episódios** (`public.nfc_security_blocks`, E2): `id`, `organization_id`, `target_type` (`PLATE`; `DESTINATION` entrará por alteração aditiva), `plate_id`, motivo/data/autor/chave/hash da aplicação e os mesmos cinco campos do desbloqueio. Garantias no banco: FK composta (empresa, placa); índice único parcial `nfc_security_blocks_open_plate_key` (no máximo **um bloqueio aberto por placa**); CHECK de encerramento completo e atômico (cinco campos juntos ou nenhum) e posterior à aplicação; trigger `nfc_security_blocks_guard` que nega DELETE, qualquer alteração dos dados da aplicação e qualquer alteração de episódio já encerrado, inclusive ao proprietário. Leitura somente para ADMIN_ADSCOM; `service_role` sem acesso.
- **RPCs** (wrappers INVOKER `serializable`, corpos SECURITY DEFINER de `nfc_lifecycle_owner`, E3): `public.nfc_block_plate(plate_id, idempotency_key, reason)` e `public.nfc_unblock_plate(plate_id, expected_block_id, idempotency_key, reason)`. Somente ADMIN_ADSCOM (concessão atual); placa inexistente e falta de permissão recebem a mesma negação (42501). Bloquear é permitido em PREPARED, ACTIVE e INACTIVE (E11) e nunca altera o estado; desbloquear exige o **episódio exato** revisado (E7), nunca ativa nem reativa. Códigos: 42501, 22023 (inclui motivo inválido), 23505 (chave reutilizada com outros parâmetros, outro ADMIN ou outra operação), PT409 (placa já bloqueada, episódio desatualizado/encerrado ou bloqueio concorrente), 55000. Respostas não devolvem o motivo.
- **Privilégios adicionais do dono do ciclo**: SELECT nos episódios; INSERT somente das colunas de aplicação (sem `applied_at`, que vem do banco); UPDATE somente das cinco colunas de desbloqueio; policies que exigem ADMIN, autoria igual à identidade da requisição e episódio ainda aberto; EXECUTE em `normalize_block_reason`/`is_valid_block_reason`. Sem DELETE, sem novas tabelas, sem novos papéis.
- **Motivo (E4/E6)**: obrigatório, normalização determinística idêntica no banco (`nfc_private.normalize_block_reason`) e no servidor (`src/lib/nfc/plate-blocks.ts`): NFC; cada sequência de espaços Unicode (tab, CR, LF, NBSP e afins) vira um espaço; extremidades removidas. Nada mais é alterado. Válido: 10 a 500 caracteres após normalizar, sem controles nem caracteres invisíveis de formatação/bidirecionais (rejeitados, nunca removidos). O **motivo normalizado integra o hash de idempotência** junto com usuário, empresa, placa, operação, episódio esperado (desbloqueio) e chave: mesma chave e mesmos parâmetros normalizados devolvem o resultado original; qualquer diferença é 23505. Visível somente ao ADMIN; a interface orienta a não incluir dados pessoais.
- **Integração com a ativação**: `activate_plate` chama `nfc_private.plate_has_open_block` após o replay e antes das demais precondições; bloqueio vigente recusa ativação e reativação com **PT423** (E5). Replay de ativação anterior ao bloqueio devolve a transição original e não cria outra. Bloqueio posterior a uma ativação não altera o estado.
- **Concorrência**: ativação, bloqueio e desbloqueio travam primeiro a linha da placa (mesma ordem), em `serializable`. Provado com transações seguradas no PostgreSQL: bloqueio confirmado antes impede a ativação concorrente (PT423 após retentativa finita do PostgREST); ativação confirmada antes permanece registrada e a placa fica bloqueada; conflito real de serialização (40001) observado diretamente no PostgreSQL; seis bloqueios simultâneos resultam em exatamente um episódio aberto (violação do índice parcial convertida em PT409, nunca em conflito de chave).
- **`nfc_private.plate_has_open_block(plate_id)`**: contrato de referência para o futuro resolver público; fail-closed (fora de contexto ADMIN recusa com 42501 em vez de responder "sem bloqueio"). O resolver precisará de caminho próprio revisado que preserve a regra; não foi implementado.

- **Pendência UNKNOWN (aplicação, não banco)**: cookie cifrado e autenticado (AES-256-GCM, nonce aleatório de 96 bits por cifragem, dados associados `adscom-nfc-pending-block:v1`), vinculado ao ADMIN e à data de emissão, com validade de 900 s e tolerância de 30 s verificadas no servidor; chave `NFC_PENDING_COOKIE_SECRET` somente no servidor (sem padrão nem fallback). Não autoriza nada: autorização, idempotência e consistência continuam no banco. Detalhes em [administração](administracao.md).

- **Observação técnica — falha intermitente (11/11/2026)**: durante a regressão da correção do cookie UNKNOWN, uma execução de `npm run test:dashboard` terminou com FAIL logo após `PASS placas admin: CLIENTE B sem mutation`, isto é, no trecho de revogação de ADMIN de `scripts/test-admin-nfc-plates-http.mjs` (remove e reinsere o papel de `admin2`). O harness oculta a mensagem de erro, e as duas execuções completas seguintes passaram (110 PASS, 0 FAIL). Causa não identificada; hipótese a verificar: tempo de propagação da revogação ou da sessão no servidor local. Se voltar a ocorrer, capturar a mensagem da asserção (log temporário no `catch` do teste) antes de qualquer correção.

### Dependência ainda aberta — bloqueio de destinos (D1)

**Atualização (incremento 6):** encerrada — o bloqueio de destinos foi integrado à ativação, à reativação e à publicação; os testes D1 (3), (4) e (7) de destino foram implementados. Texto original:

O bloqueio organizacional de **destinos** não existe. O corpo de `activate_plate` traz o marcador `BLOQUEIOS DE DESTINO NAO VERIFICADOS` no ponto de integração (verificado pelo pgTAP 007). **Ativação e reativação continuam não prontas para produção** até que esse bloqueio seja integrado na mesma transação e as demais condições de lançamento (resolver, domínio, aplicação remota) sejam atendidas. Situação dos testes D1 do incremento 4: implementados (1), (2), (4), (5), (6), (7), (8), (9) e (10) para bloqueio de **placa**; **pendentes** (3) destino vigente bloqueado recusa ativação/reativação e as variantes de (4) e (7) para bloqueio de **destino**.

Validação local: 553/553 pgTAP (8 arquivos, 97 novos em `008_nfc_security_blocks.test.sql`; 007 atualizado para o novo marcador), 40/40 unitários, lint, TypeScript, build, `npm run test:rls:api` e `npm run test:dashboard` (10 cenários de API com JWT real e transações seguradas no PostgreSQL; 7 cenários de interface). Fora deste incremento: bloqueio de destinos, resolver público, desativação, interface do CLIENTE, menus e métricas; endurecimento de `service_role`/`postgres` e da integridade estado ↔ histórico continua separado (E10).

## V1 NFC — incremento 4: ativação e reativação de placas (10/11/2026)

Nova migration `20261111000100_nfc_plate_lifecycle.sql`, aplicada por `npm run db:migrate` **somente no ambiente local**; pendente no remoto junto com as dos incrementos 1 e 2. Aditiva: não altera objetos, policies ou contratos anteriores.

- **RPC única** `public.nfc_activate_plate(plate_id, expected_status, base_configuration_revision, idempotency_key)`: wrapper INVOKER com `default_transaction_isolation = serializable`, executável só por `authenticated`; corpo SECURITY DEFINER `nfc_private.activate_plate` do novo papel `nfc_lifecycle_owner` (NOLOGIN, sem BYPASSRLS, sem tabelas; separado de `nfc_configuration_owner`, cujas policies aceitam CLIENTE — D7). Transições permitidas: `PREPARED → ACTIVE` (ativação) e `INACTIVE → ACTIVE` (reativação), exclusivas de ADMIN_ADSCOM (concessão própria e atual).
- **Precondições revalidadas na transação** (linha da placa travada): estado igual ao revisado, revisão de configuração igual à revisada (D3), configuração vigente existente, modo DIRECT e destino aprovado por `is_https_destination`. Nada é criado automaticamente.
- **Códigos**: 42501 negado, 22023 pedido inválido, 23505 chave reutilizada com outros parâmetros, PT409 estado/configuração desatualizados ou placa já ativa (sem transição duplicada), **PT422** precondição não atendida (D8), 55000 isolamento insuficiente. Nunca 40001 manual.
- **Idempotência**: chave global + hash do pedido (identidade, empresa, placa, estado esperado, base, chave). Mesma chave e parâmetros devolvem a transição original (`IDEMPOTENT_REPLAY`); outros parâmetros, 23505.
- **Auditoria** (`public.nfc_plate_status_transitions`): organização, placa, `lifecycle_revision`, estado anterior/novo, configuração e revisão utilizadas (FK composta para a mesma placa/empresa), chave da operação, hash, autoria e data. UPDATE/DELETE negados por trigger, inclusive ao proprietário. Unicidade (empresa, placa, revisão de ciclo). Leitura somente para ADMIN_ADSCOM (D6); CLIENTE vê apenas o estado da placa. Sem motivo/observação (D5).
- **Placa**: nova coluna `lifecycle_revision` (D4), incrementada uma vez por transição. Entre os papéis de usuário e técnicos, somente `nfc_lifecycle_owner` tem UPDATE em `status`/`lifecycle_revision`, com policy que exige ADMIN e `status = 'ACTIVE'`; authenticated, anon e o dono de configuração não alteram estado (credenciais privilegiadas: ver limite abaixo).
- **Limite consciente**: o estado não é amarrado por constraint a uma transição registrada, porque fixtures dos incrementos 2 e 3 criam placas ACTIVE diretamente pelo proprietário. A garantia vem dos grants/policies (provada no pgTAP) e vale para as credenciais de usuário (`authenticated`/`anon`) e para os donos técnicos. Credenciais privilegiadas que contornam RLS por definição — `postgres` e `service_role`, este com os grants padrão do Supabase em `nfc_plates` desde o incremento 1 — ainda podem alterar `status` diretamente, sem transição registrada; não são usadas no código comum e não devem ser usadas para mudar estado. O `postgres` mantém ADMIN OPTION (sem herança nem SET) sobre `nfc_configuration_owner` e `nfc_lifecycle_owner`, concessão automática ao criador do papel. Endurecimento futuro possível, sujeito a aprovação: FK da placa para a transição vigente (com migração das fixtures) e revisão dos grants de `service_role` nas tabelas NFC.

### Dependência obrigatória — bloqueios (D1)

**Atualização (incremento 5):** o bloqueio de **placa** foi integrado à ativação (PT423); o bloqueio de **destino** continua pendente — ver a seção do incremento 5. Texto original do incremento 4: o mecanismo de bloqueios **não existe** e **a RPC não verifica bloqueios** de placa nem de destino. Nenhuma verificação é simulada e a precondição "placa/destino não bloqueados" **não** é considerada atendida. O corpo traz o marcador `BLOQUEIOS NAO VERIFICADOS` no ponto de integração (o pgTAP falha se ele sumir sem substituto). **Ativação e reativação não estão prontas para produção** até que o incremento de bloqueios integre a verificação **nesta mesma transação** e as demais condições de lançamento (resolver, domínio, aplicação remota) sejam atendidas. Desbloquear nunca poderá reativar automaticamente, e as regras de estado não devem ser alteradas para contornar essa dependência.

Testes de segurança exigidos quando os bloqueios existirem: (1) ativação de placa PREPARED bloqueada recusada; (2) reativação de placa INACTIVE bloqueada recusada; (3) ativação/reativação com destino vigente bloqueado na organização recusada; (4) bloqueio aplicado entre revisão e confirmação causa recusa (concorrência real entre ADMINs, sem transição); (5) desbloqueio não altera estado nem cria transição; (6) bloqueio posterior de placa ACTIVE não muda o estado; (7) replay de chave anterior ao bloqueio não contorna o bloqueio nem cria nova transição; (8) bloqueio de outra organização não afeta a placa; (9) CLIENTE não aplica, remove nem lê bloqueios de forma a contornar a ativação; (10) remoção do marcador `BLOQUEIOS NAO VERIFICADOS` acompanhada de teste que prove a verificação.

Validação local: 456/456 pgTAP (7 arquivos, 77 novos em `007_nfc_plate_lifecycle.test.sql`), 34/34 unitários, lint, TypeScript, build, `npm run test:rls:api` e `npm run test:dashboard` (8 cenários de API com JWT real, incluindo concorrência entre administradores, PT409 imediato, resposta perdida reconciliada e 55000 em READ COMMITTED; 7 cenários de interface). Fora deste incremento: desativação e pedidos, bloqueios, resolver público, menus e métricas.

## V1 NFC — incremento 2: configuração publicada da placa, modo direto (10/11/2026)

Nova migration `20261110000100_nfc_plate_configurations.sql`, aplicada por `npm run db:migrate` **somente no ambiente local**; pendente no remoto, assim como a do incremento 1. Decisão 6: `public.nfc_plate_configurations` guarda revisões imutáveis (modo `DIRECT`, destino HTTPS, unidade histórica, chave de idempotência global, hash do pedido, autoria) com FK composta para a placa; `nfc_plates` ganha `configuration_revision` e `current_configuration_id` (FK composta para a revisão atual; placas existentes ficam sem configuração). Triggers negam UPDATE/DELETE das revisões, inclusive ao proprietário, e um trigger diferido impede confirmar revisão órfã (cada revisão é a atual ou tem sucessora imediata).

Publicação por RPC transacional única (direção P4 comprovada no ADSCOM NFC LAB, P3-C 9/9): wrapper INVOKER `public.nfc_configure_plate_direct(plate_id, base_revision, idempotency_key, destination_url)` com `default_transaction_isolation = serializable`, executável só por `authenticated`; corpo SECURITY DEFINER em `nfc_private` (schema não exposto) pertencente ao papel `nfc_configuration_owner` (NOLOGIN, sem BYPASSRLS, sem tabelas, RLS própria). Identidade de `nfc_private.request_uid()`, cópia exata de `auth.uid()` (o `postgres` não tem GRANT OPTION no schema `auth`; o pgTAP compara os dois corpos). A organização vem da placa travada, nunca do cliente. Opção A: ADMIN_ADSCOM em qualquer estado; CLIENTE somente em placa ACTIVE da própria organização. Erros: 42501, 22023 (destino fora do contrato HTTPS conservador), 23505 (conflito de idempotência), PT409 (base desatualizada, nunca 40001, que o PostgREST retenta) e 55000 (isolamento insuficiente). Authenticated lê revisões pelo grafo existente e não escreve configurações nem o ponteiro. Delta de fundação autorizado: o dono técnico lê apenas as próprias linhas do chamador em `organization_members` e `user_global_roles`.

Servidor: `src/lib/nfc/plate-configuration.ts` valida o pedido, chama a RPC pelo cliente da sessão e classifica CONFIRMED/ABORTED/UNKNOWN (timeout nunca é falha definitiva; reenviar a mesma chave reconcilia). Sem interface neste incremento. O harness HTTP desliga somente o trigger de imutabilidade dentro da transação local de limpeza.

Validação local: 379/379 pgTAP (6 arquivos, 76 novos), 25/25 unitários, lint, TypeScript, `npm run test:rls:api` e `npm run test:dashboard` (build, HTTP/RLS com Auth real, incluindo concorrência, PT409 imediato e reconciliação) passaram, com fixtures removidas e trigger reativado. Antes de aplicar no remoto: conferir a versão do PostgREST hospedado (comportamento de isolamento comprovado na v14.5) e o corpo de `auth.uid()` remoto. Fora deste incremento: ativação, bloqueios de destino, menus, URL pública, eventos e rate limiting.

## V1 NFC — incremento 1: identidade das placas (10/11/2026)

Nova migration `20261109000100_nfc_plates_foundation.sql`, aplicada por `npm run db:migrate` **somente no ambiente local**; permanece pendente no remoto, que segue com as quatro migrations anteriores. `public.nfc_plates`: id UUID, organization_id obrigatório, location_id opcional com FK composta para locations(organization_id, id), public_code, status, created_at e created_by. Código público conforme P7/decisão 8: CHECK de Base64URL canônico de 16 bytes (22 caracteres, último em A/Q/g/w), sensível a caixa e UNIQUE global. Status com CHECK PREPARED/ACTIVE/INACTIVE, default PREPARED. created_by sem FK (default auth.uid()) para sobreviver à exclusão Auth. FKs RESTRICT, UNIQUE (organization_id, id) e índice (organization_id, location_id).

Authenticated recebe SELECT e INSERT(organization_id, location_id, public_code); sem UPDATE/DELETE, portanto id, código, tenant, unidade, estado e autoria são imutáveis e códigos emitidos não são reutilizados. Policies `nfc_plates_select_member_or_admin` e `nfc_plates_insert_admin` (ADMIN_ADSCOM, created_by = auth.uid(), status PREPARED); anônimo sem acesso. Sem SECURITY DEFINER e sem alterar policies existentes. Fora deste incremento: ativação, configuração/modos, menus, URL pública, eventos, desativação e bloqueios.

Validação local: 303/303 pgTAP (5 arquivos), 18/18 unitários, lint, TypeScript e `npm run test:dashboard` (build, HTTP/RLS, API de placas, administração de placas e dashboard) passaram, com remoção das fixtures confirmada.

## Etapa 11B.2 — fundação local de Presença (03/10/2026)

Nova migration incremental: `20261003000100_digital_channels_foundation.sql`, aplicada por `npm run db:migrate` **somente no ambiente local**, sem reset. Histórico local final: 20260926000100, 20261001000100 e 20261003000100. As duas migrations anteriores permanecem intactas; nenhuma operação no Supabase remoto foi executada nesta etapa.

`public.digital_channels` implementa as sete colunas aprovadas: id, organization_id obrigatório, location_id opcional, type, url, created_at e updated_at. PK UUID automática; type text + CHECK (SITE, WHATSAPP, GOOGLE_BUSINESS_PROFILE); URL HTTPS básica de até 2048 caracteres, sem trim silencioso, whitespace/controles ou credenciais na autoridade. FK direta de organization e FK composta (organization_id, location_id) para locations(organization_id, id), ambas DELETE RESTRICT; MATCH SIMPLE permite institucional NULL sem dispensar organization. Sem source, unicidade por tipo, DELETE, soft delete ou integrações.

Authenticated recebe SELECT, INSERT(organization_id, location_id, type, url) e UPDATE(location_id, url). Três policies: `digital_channels_select_member_or_admin`, `digital_channels_insert_admin` e `digital_channels_update_admin`. RLS restringe clientes à leitura de empresas vinculadas e escrita ao ADMIN_ADSCOM consultado no banco; anônimo sem acesso. Tenant, id, type e created_at são imutáveis pela API; updated_at é automático. A função específica SECURITY INVOKER, com search_path fixo e EXECUTE direto revogado, mantém a data por trigger somente quando url/location_id muda. Policies históricas e Auth não foram alterados.

Índices: PK id e B-tree não único (organization_id, location_id), reavaliado após inspeção do schema local e confirmado sem duplicação. Detalhes, justificativas e limites em [schema de Presença](schema-presenca.md).

Validações: `npm run test:db` passou com **237/237** (90 anteriores + **147 novos**); `test:rls:api` e `test:dashboard` passaram com os novos testes de canais e toda a regressão anterior, incluindo administração/unidades. Lint, TypeScript, **13/13 unitários**, build habitual final e git diff --check passaram. A matriz A–X usa JWT real local; Y corresponde à regressão completa. Nenhum teste anterior foi removido ou reduzido.

A fixture de fronteira de URL foi corrigida após a primeira execução pgTAP (comprimento do prefixo calculado em vez de presumido); a migration não precisou mudar. Docker/unitários exigiram permissão ambiental do sandbox, sem correção funcional. Fixtures SQL usam rollback. O harness HTTP agora remove canais antes de unidades e confere ausência por UUID após limpeza. Auditoria final local confirmou zero registros nas cinco tabelas públicas do projeto e em auth.users, como antes da execução. Nenhum dado remoto foi alterado.

Sem interface de Presença, commit/push ou início da 11C. Os registros das etapas anteriores abaixo são históricos, inclusive contagens e referências a migration única.

## Etapa 09B — fundação de unidades (01/10/2026)

Migration aditiva: `supabase/migrations/20261001000100_locations_foundation.sql`. Aplicada **somente no Supabase local** por `npm run db:migrate` (`migration up --local`), após conferir o histórico local. A migration de 20260926000100 permanece intacta. Não houve SQL, aplicação ou inspeção remota. Os registros de migration única e resultados das etapas anteriores abaixo são históricos.

Organization continua sendo tenant, com 0..N locations. A migration não insere dados, não exige unidade para empresas existentes e não cria unidade fictícia para empresas digitais. Segue a [arquitetura aprovada na 09A](modelo-empresa-unidades.md), preservada sem reescrita.

| Coluna de public.locations | Definição |
| --- | --- |
| id | uuid PRIMARY KEY DEFAULT gen_random_uuid() |
| organization_id | uuid NOT NULL REFERENCES public.organizations(id) ON DELETE RESTRICT |
| name | text NOT NULL CHECK (length(btrim(name)) > 0 AND length(name) <= 160) |
| created_at | timestamptz NOT NULL DEFAULT now() |

Não há normalização automática do nome nem unicidade por nome. Foram criados somente os índices das constraints: `locations_pkey` sobre id e `locations_organization_id_id_key` UNIQUE sobre (organization_id, id). O segundo atende consultas começando pela empresa e oferece alvo para futuras FKs compostas; não há índice redundante isolado de organization_id. Nenhuma tabela de recurso futuro foi criada pela migration.

A FK RESTRICT impede excluir organization com locations, inclusive em operação privilegiada. A API comum continua sem DELETE de organizations. Também não recebe DELETE de locations nesta fase, coerente com a decisão da 09A de adiar exclusão física; admin pode criar e editar nome, não remover ou transferir unidade. Não há cascade, soft delete ou status acrescentado.

### Grants e policies

RLS habilitada em locations; privilégios anteriores de PUBLIC, anon e authenticated revogados somente nessa nova tabela. Authenticated recebe SELECT, INSERT apenas em (organization_id, name) e UPDATE apenas em name. Os grants não concedem autorização por si: policies restringem as linhas. IDs, tenant e data não podem ser alterados pela API comum; id/data também não podem ser fornecidos no INSERT. Sem DELETE, TRUNCATE ou escrita do CLIENTE.

- `locations_select_member_or_admin`: lê quando existe membership próprio da organization, identificado por auth.uid(), ou concessão própria ADMIN_ADSCOM.
- `locations_insert_admin`: WITH CHECK de ADMIN_ADSCOM consultado no banco.
- `locations_update_admin`: USING e WITH CHECK de ADMIN_ADSCOM consultado no banco.

O grafo segue sem ciclos: locations consulta memberships/papéis; esses não passam a consultar locations. Não há funções SECURITY DEFINER, service_role, location_members ou papéis por unidade. Revogação de membership/papel retira acesso na consulta seguinte, sem depender de atualização de papel no JWT. CLIENTE lê todas as unidades de suas empresas e não escreve; admin usa sessão normal com acesso global de leitura/criação/edição de nome; anônimo não lê nem escreve.

### Testes e validação da 09B

`002_locations.test.sql` acrescenta 38 asserções pgTAP, com fixtures em transação e rollback. As 52 anteriores em `001_multi_tenant.test.sql` permanecem intactas (90 no total). Cobrem organização com zero unidades, criação e defaults, A/B por UUID, sem vínculo, admin sem membership, anônimo, escrita proibida, edição administrativa, FK, campos obrigatórios, limites do nome, ID/data/tenant protegidos, DELETE bloqueado, RESTRICT e revogações.

Uma sonda de FK composta é criada somente no schema de teste `locations_test`, dentro da transação, e removida pelo rollback. Verifica par correto e INSERT/UPDATE cross-organization recusados; não é uma tabela de negócio implantada. A primeira execução parou após 27 novas asserções porque a sonda usava TEMP TABLE referenciando tabela permanente, combinação não aceita pelo PostgreSQL. O teste foi corrigido para schema transacional não exposto; a repetição passou sem alteração da migration.

`scripts/test-locations-api.mjs` é chamado pelo harness existente `test:rls:api`, também incluído em `test:dashboard`. Usa as mesmas fixtures locais e JWTs normais: duas unidades por A/B, leitura própria e UUID alheio, multiempresa/sem vínculo, anônimo, admin criando/editando, FK/CHECK e grants bloqueando escrita indevida. A revogação de cliente/admin no harness também verifica locations. A limpeza remove primeiro as unidades apenas das organizações desta execução, depois vínculos/empresas/usuários. Não lê .env.local nem aceita URL remota.

| Validação | Resultado desta etapa |
| --- | --- |
| npm run lint | Passou |
| npm run typecheck | Passou |
| npm test | 13/13 passaram |
| npm run test:db | 90/90 passaram após correção da sonda de teste |
| npm run test:rls:api | Passou; fixtures locais removidas |
| npm run test:dashboard | Passou; administração, dashboard e HTTP/RLS; fixtures removidas |
| npm run build | Passou após dashboard; build habitual restaurado |
| git diff --check | Passou; arquivos novos também conferidos sem staging |

Consulta local final confirmou locations=0, schema locations_test ausente e zero usuários das fixtures HTTP. Docker/Supabase local já estavam em execução; não houve reset nem instalação. A CLI informou atualização disponível, mas não foi atualizada. Nenhuma mudança em src/, tipos da aplicação, cookies ou interface foi necessária. Não há tela/cadastro/seletor de unidade no produto. Endereço, contatos, dados fiscais, geolocalização, timezone, status, is_primary, slug, updated_at, horários, Google, avaliações e NFC seguem adiados. Etapa 10 não iniciada. Sem staging, commit ou push; checkpoint ddad923 preservado.

## Estado real

Etapa 08: a migration única permanece intacta. A suíte atual inclui 52 asserções pgTAP, HTTP/RLS e administração/dashboard; resultados da reexecução em [consolidação](consolidacao.md). O usuário informou validação manual remota na Etapa 05 e revisão funcional na Etapa 07. O agente não inspecionou nem alterou o remoto; não se infere o histórico remoto a partir do checkout. Os parágrafos seguintes registram as execuções locais anteriores.

**Etapa 05, 29/09/2026:** repetição local aprovada com 52 asserções pgTAP e suíte HTTP ampliada. As quatro novas asserções SQL cobrem nome de B por UUID, vínculos de A invisíveis a B, ausência de memberships e UUID conhecido para usuário sem vínculo. A suíte HTTP também exercita as leituras de `/app` para cinco perfis e UUID direto de A como B/sem vínculo. Fixtures HTTP removidas; SQL usa rollback. Nenhuma migration, policy ou configuração remota alterada. Os resultados abaixo de 27/09 são o histórico da Etapa 03.

**Validação local concluída em 27/09/2026.** A inicialização do Supabase local aplicou a migration. `npm run db:migrate` confirmou que não havia migrations pendentes. As 48 asserções pgTAP e os cenários A–I da suíte HTTP passaram. Não houve alteração nas policies ou na migration.

Na primeira execução, pgTAP parou após oito asserções por erro de sintaxe do teste: CTEs com UPDATE/DELETE estavam aninhadas em argumentos de função. Seis asserções foram corrigidas colocando a CTE no nível superior, mantendo os mesmos resultados esperados. A repetição completa passou. O NOTICE sobre pgTAP já instalado é informativo.

A limpeza foi confirmada por consulta local: organizations=0, organization_members=0, user_global_roles=0 e usuários de teste=0. Os testes SQL usam rollback; a suíte HTTP removeu suas fixtures. A indisponibilidade de Docker registrada na entrega anterior foi resolvida pelo desenvolvedor.

O projeto remoto ADSCOM Dashboard, região São Paulo, foi informado pelo desenvolvedor. Na execução original da Etapa 03, o agente não autenticou nem vinculou a CLI a ele. Na auditoria da Etapa 08, supabase/.temp/project-ref não foi encontrado neste checkout. Nenhuma operação remota foi executada; o schema remoto não foi inspecionado. Não foram criadas contas ou empresas de teste remotas.

## Configurar a aplicação

Copie `.env.example` para `.env.local`, sem sobrescrever um arquivo local já configurado. Preencha localmente:

```dotenv
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
```

Use a URL HTTPS do projeto e sua Publishable Key (`sb_publishable_...`), obtidas nas configurações do Supabase. Não cole valores reais na documentação, código ou arquivos versionados. `.env.local` está ignorado pelo Git. Não foi criado um arquivo com credenciais reais nesta entrega.

Esses dois valores podem estar no navegador; a chave publicável identifica a aplicação, não concede privilégios administrativos. JWTs de sessão identificam usuários e também devem ser protegidos contra exposição em logs. service_role, secret keys, senha PostgreSQL e token pessoal da CLI nunca podem entrar no bundle nem em variáveis NEXT_PUBLIC_. Nenhuma dessas credenciais privilegiadas é usada nos clientes implementados.

As fábricas em `src/lib/supabase/client.ts` e `server.ts` leem a configuração somente quando chamadas. A página inicial não as chama; build e página inicial continuam funcionando sem `.env.local`. Isso **não comprova conexão com o projeto real**. `env.ts` rejeita chave secret/JWT em lugar da Publishable Key e URL remota sem HTTPS. Essa validação de formato não prova que a chave existe ou pertence ao projeto.

`@supabase/ssr` fornece os clientes com cookies adequados ao Next.js, e `@supabase/supabase-js` fornece o SDK exigido por ele. O cliente servidor é criado por requisição e usa `next/headers`, que não pode ser importado por Client Components. Na Etapa 04, Server Components usam leitura de cookies e o proxy persiste a renovação antes da renderização. Server Actions passam writeCookies=true para login/logout; erros de gravação nesses contextos não são silenciados. Há login mínimo e-mail/senha e logout, sem callbacks. Consulte autenticacao.md.

## Migration e permissões

Arquivo: `supabase/migrations/20260926000100_multi_tenant_foundation.sql`. Cria as três tabelas em transação, com constraints, índices, RLS e grants na mesma entrega. Não insere usuários, empresas ou administradores. O nome e a ordem da migration devem permanecer estáveis depois que ela for aplicada a um ambiente compartilhado.

| Tabela definida | Integridade | Policies |
| --- | --- | --- |
| organizations | UUID automático; nome não vazio; data automática | organizations_select_member_or_admin, organizations_insert_admin, organizations_update_admin |
| organization_members | PK empresa/usuário; FKs; CLIENTE por CHECK; índice user_id/organization_id | members_select_own_or_admin, members_insert_admin, members_update_admin, members_delete_admin |
| user_global_roles | PK usuário/papel; FK; ADMIN_ADSCOM por CHECK | global_roles_select_own |

Usuário excluído remove vínculos/papéis por CASCADE. A FK de empresa usa RESTRICT. Não há grant/policy para excluir organizações pela API comum, mesmo para administrador.

Grants anteriores de PUBLIC, anon e authenticated são removidos **apenas dessas três tabelas novas**. authenticated recebe SELECT nas três, INSERT/UPDATE apenas da coluna name em organizations, INSERT/UPDATE de organization_id/user_id/role e DELETE em organization_members. Não recebe escrita de user_global_roles, alteração de IDs de empresas, timestamps, TRUNCATE ou outros privilégios. Os grants permitem a operação ao papel PostgreSQL; as policies decidem qual usuário pode realizá-la. service_role não é usado como caminho administrativo da aplicação.

**Não há funções SQL auxiliares nem SECURITY DEFINER.** O grafo de leitura é acíclico: papéis globais → auth.uid(); membros → papéis globais; empresas → membros/papéis globais. A subconsulta de administrador também sofre RLS, portanto vê somente a concessão do próprio usuário. Não ampliar global_roles_select_own sem revisar todas as policies dependentes. Revogações são lidas no banco na próxima consulta, sem depender de um papel guardado no JWT. As policies de UPDATE possuem USING e WITH CHECK.

## Ambiente local e migrations

### Política de ambientes para desenvolvimento

O desenvolvimento manual usa **Next.js em localhost → Supabase local**, com `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321` e a Publishable Key da instância local em `.env.local`, ignorado pelo Git. Os testes automatizados também usam exclusivamente Supabase local. O ambiente implantado deve receber a configuração do Supabase remoto explicitamente no deploy; o projeto remoto não é o destino do `npm run dev` normal.

Após alterar `NEXT_PUBLIC_*`, encerre o processo anterior e inicie novamente `npm run dev`. Não execute as suítes integradas simultaneamente ao servidor de desenvolvimento: elas compartilham artefatos do Next.js.

Para a revisão manual da Etapa 11C.2.1, foram preparados dados locais descartáveis e independentes do remoto: `admin-local@adscom.test` com ADMIN_ADSCOM, Empresa A Local com Unidade Águas Claras 01, Empresa B Local e `cliente-a-local@adscom.test` vinculado somente à Empresa A Local. O estado inicial não possui canais digitais. Esses registros são dados de desenvolvimento manual, não fixtures automatizadas; suas senhas exclusivas ficam fora do repositório.

**O vínculo da Supabase CLI com o projeto remoto é independente do `.env.local`.** Portanto, comandos `--linked` continuam exigindo revisão explícita do destino e autorização para a operação remota.

Pré-requisitos: Node conforme README e Docker Desktop com contêineres Linux instalado/em execução. A CLI já está nas dependências de desenvolvimento; `npm ci` a instala. Não precisa fazer login no Supabase para testes locais. Os comandos abaixo criam/iniciam contêineres e podem baixar imagens; não são comandos de implantação remota.

```sh
npm run db:start
npm run db:migrate
npm run test:db
npm run test:rls:api
npm run db:stop
```

`db:start` inicia a stack local e aplica migrations no primeiro provisionamento. `db:migrate` aplica somente migrations locais pendentes, sem reset. `db:stop` encerra a stack sem a opção de apagar volumes. Não há script de reset remoto. Para provar criação desde banco vazio, use uma instalação local nova e descartável; não apague um ambiente com dados sem revisar e autorizar essa ação.

`supabase/config.toml` identifica o projeto local como adscom-dashboard, PostgreSQL 17 (padrão gerado pela CLI), API 54321 e banco 54322. Confirmar a versão principal do PostgreSQL remoto antes de homologar a migration. A API expõe somente public. Não há seed. Cadastro habilitado e confirmação de e-mail desabilitada são configurações **somente do Auth local**, necessárias aos testes descartáveis; não aplicar essas opções ao remoto nem confundir com cadastro público implementado na aplicação.

## Testes de isolamento

`npm run test:db` executa os dois arquivos SQL e soma 90 asserções após a Etapa 09B. A suíte original contém 52 asserções (48 originais e quatro da Etapa 05) em `supabase/tests/database/001_multi_tenant.test.sql` via pgTAP. A preparação de fixtures ocorre com o proprietário local; as verificações de acesso fazem SET LOCAL ROLE authenticated/anon e definem request.jwt.claims para simular o contexto do Auth. Somente preparação, integridade e limpeza usam o proprietário. O arquivo termina em ROLLBACK; fixtures não persistem. Ele não deve ser executado em produção nem com `--linked`.

`npm run test:rls:api` usa Supabase Auth local para criar seis usuários temporários `rls-<UUID>-<papel>@example.test` com senhas aleatórias apenas em memória. As requisições usam chave pública local e JWTs emitidos pelo Auth, sem service_role. O script não lê `.env.local`, fixa a API em 127.0.0.1:54321, exige contexto Docker local e usa somente o contêiner supabase_db_adscom-dashboard. Obtém a chave pública via status da CLI em memória, sem exibir sua saída.

Para preparar vínculos/concessões e limpar fixtures, o teste usa `docker exec ... psql` no contêiner local como postgres. Isso serve exclusivamente à preparação/limpeza do teste e não é o mecanismo de acesso da aplicação. Organizações são marcadas TESTE API e UUID da execução. A limpeza ocorre em finally e reporta o identificador da execução se falhar. Uma interrupção forçada pode deixar resíduos; revise somente os registros identificados daquela execução no banco local. Não adaptar esse teste para receber URL remota.

| Cenário solicitado | Resultado esperado | Resultado nesta entrega |
| --- | --- | --- |
| A | Cliente A vê somente A | Passou — pgTAP e HTTP local |
| B | UUID direto de B não retorna dados para A | Passou — pgTAP e HTTP local |
| C | Cliente não cria organization | Passou — pgTAP e HTTP local |
| D | Cliente não cria vínculo com B | Passou — pgTAP e HTTP local |
| E | Cliente não se promove a ADMIN_ADSCOM | Passou — pgTAP e HTTP local |
| F | Administrador vê A e B | Passou — pgTAP e HTTP local |
| G | Administrador cria organization | Passou — pgTAP e HTTP local |
| H | Anônimo sem acesso | Passou — pgTAP e HTTP local |
| I | Revogação de vínculo retira acesso com mesmo JWT | Passou — pgTAP e HTTP local |

A suíte SQL também cobre cliente B, múltiplos vínculos, usuário sem vínculo, leitura de concessões próprias, edição/remoção de vínculos, proibição de escrita de papéis globais por admin, revogação de admin, troca de organization_id por cliente, grants de colunas, CHECKs, RESTRICT, CASCADE e ativação de RLS. A suíte HTTP complementa os cenários A–I e parte dessas verificações. Uma atualização/deleção bloqueada por RLS pode retornar zero linhas em vez de erro; os testes consideram esse comportamento. Infraestrutura indisponível resulta em código de saída diferente de zero, nunca em aprovação silenciosa.

`npm test` contém 13 testes de configuração do SDK, credenciais, seleção de empresa e entradas administrativas. Ele não substitui testes de RLS nem demonstra conexão com Supabase.

## Aplicar ao projeto remoto — procedimento não executado pelo agente

Primeiro concluir testes locais e revisar o SQL. A Publishable Key não tem permissão para migrations. A CLI pode precisar autenticar a conta Supabase e de acesso administrativo ao banco; esses dados ficam no armazenamento local da CLI ou no prompt seguro, nunca em arquivos versionados ou argumentos contendo senhas.

1. `npm run supabase -- login`: autentica a CLI na conta de gestão, não um usuário cliente do SaaS. Realizar interativamente; não compartilhar token no chat.
2. `npm run supabase -- link --project-ref SEU_PROJECT_REF`: vincula este checkout ao projeto escolhido. Conferir nome, região, referência e versão PostgreSQL; se pedir senha do banco, informar apenas no prompt seguro.
3. `npm run supabase -- migration list --linked`: conferir histórico remoto. Se aparecerem migrations ou tabelas inesperadas, parar e reconciliar antes de aplicar; não usar repair/reset para esconder divergências.
4. `npm run supabase -- db push --dry-run`: revisar migrations pendentes. Dry-run lista o que seria aplicado; não valida todo o SQL ou a segurança das policies.
5. Após revisão do destino e do resultado, `npm run supabase -- db push`: aplica a migration pendente, criando somente as três tabelas, índice, constraints, grants e policies. Não executado nesta entrega.

Não resetar o remoto. Se já existirem tabelas de mesmo nome, a migration falhará em vez de sobrescrevê-las. Não criar tabelas manualmente no Dashboard. A concessão do primeiro ADMIN_ADSCOM fica para uma operação privilegiada controlada separada, após identificar o usuário Auth correto; nenhum administrador é concedido por esta migration.

## Validação local do 08F.1 — 22/11/2026

O histórico do banco local foi consultado diretamente: 22 migrations aplicadas, incluindo `20261122000100_nfc_google_review_button.sql`. Nenhuma migration foi aplicada nesta revisão; nenhuma operação remota foi realizada. Os registros anteriores deste documento são históricos, não um inventário atualizado de todos os incrementos.

Para preservar a homologação M3.3, o harness aceita `npm run test:dashboard -- --preserve-resolver-credentials`. Ele lê somente a conexão do executor da configuração local, exige `127.0.0.1:54322/postgres` e papel `nfc_resolver_executor`, valida a conexão antes de criar fixtures e não altera/remove sua senha. Sem a opção, uma senha existente impede a execução antes de criar fixtures. Falhas têm identificação sanitizada da etapa; não registrar erros brutos, URLs de conexão ou credenciais.

Nesta revisão, o executor estava com senha nula antes dos testes. A primeira tentativa HTTP foi interrompida antes das fixtures. Após autorização humana específica, foi restabelecido somente o valor já configurado para homologação, sem gerar outra senha nem editar arquivos de ambiente.

O teste HTTP do Google foi ampliado para confirmar pela Server Action real da tela: adicionar → publicar → ocultar → republicar → reexibir → republicar. As verificações abrangem página pública em cada transição, ausência de efeito público antes da publicação, Google no topo, contagem preservada e snapshots históricos `1:true,2:false,3:true`.

As falhas globais conhecidas do pgTAP não devem ser corrigidas removendo a homologação: a fixture acrescenta oito menus e publicações visíveis ao dono do resolvedor, 37 botões visíveis e oito imagens publicadas. As consultas de contagem e pertença confirmaram que esses registros adicionais pertencem à empresa fictícia M3.3. Os testes 013 (67–69), 016 (12 e 14) e 021 (61 e 69) pressupõem ausência desses registros. O teste 010 também pressupõe executor sem senha, incompatível com a credencial de homologação restaurada. Nenhuma dessas asserções foi removida ou enfraquecida.

| Verificação desta revisão | Resultado real |
| --- | --- |
| `npm test` | 141 PASS, saída 0 |
| `npm run lint` e revisão ESLint dos dois scripts alterados | Saída 0 |
| `npm run typecheck` | Saída 0 |
| `npm run test:dashboard -- --preserve-resolver-credentials` | Reprodução final completa: saída 0; ciclo Google pela confirmação HTTP passou nas duas execuções que chegaram à regressão |
| pgTAP 022 isolado | 47/47 PASS, saída 0 |
| `npm run test:db` final | 1.667/1.675 PASS, 22 arquivos, saída 1; oito falhas explicadas acima, sem excluir a fixture ou alterar as asserções |
| `npm run build` habitual após o harness | Saída 0; primeira tentativa no sandbox foi bloqueada na criação de junction do Turbopack, repetida com permissão de execução |
| `git diff --check` | Saída 0; não cobre arquivos não rastreados |

**Ocorrência HTTP não resolvida:** a primeira execução com conexão válida terminou com saída 1 depois da mensagem da linha 52 de `scripts/test-nfc-public-resolver-db.mjs` e antes da mensagem da linha 76. O intervalo contém conexão, sessão ociosa (asserção na linha 59) e limite de conexões (linha 72). O catch original não preservou a exceção: não é possível afirmar qual asserção ou operação falhou. Acrescentado somente diagnóstico sanitizado de arquivo/linha e indicação de AssertionError, sem mensagem, valores ou stack bruta. A reprodução completa passou sem alterar esse teste, o timeout ou os privilégios. Causa e asserção original permanecem INDETERMINADAS; nenhuma correção fora do 08F.1 foi aplicada. Não apresentar a repetição bem-sucedida como prova de eliminação da intermitência.

**Preservação:** ao final, as contagens e os resumos agregados de integridade são idênticos ao baseline nas tabelas conferidas: 10 placas, nove menus, 18 publicações, oito assets e oito objetos do Storage. Somente fixtures próprias do harness foram removidas. A credencial restabelecida foi preservada; portas 3000, 3106 e 3107 sem listeners ao encerrar. Nenhum reset, alteração da fixture M3.3, migration, commit, push, deploy ou acesso ao NFC LAB. O símbolo Google continua provisório. 08F.2–08F.4 não iniciados.

**Parecer da execução inicial:** ciclo funcional local do 08F.1 validado, sujeito à revisão humana dos resultados e das exceções ambientais. Naquela execução, a regressão pgTAP integral não estava verde. O fechamento dessas oito falhas está registrado abaixo; a ocorrência HTTP intermitente continua pendente de diagnóstico se reaparecer. Não autoriza produção nem o próximo incremento.

### Fechamento das pendências de regressão — 22/11/2026

Os testes 013, 016 e 021 agora calculam, antes de criar suas fixtures, a expectativa dos registros preexistentes permitidos pelo contrato. A expectativa é derivada das relações de publicação/placa/objeto, não da resposta do papel ou helper sob teste. As consultas reais continuam globais e as comparações continuam exatas; registros indevidos, históricos e órfãos das fixtures continuam sujeitos às asserções negativas. Não foram fixados IDs ou quantidades da M3.3, removidos dados, ampliadas policies ou substituídas igualdades por limites permissivos. O teste 016 também compara integralmente os registros preexistentes de `storage.objects` ao final de suas operações.

O pressuposto de senha nula do teste 010 foi separado em duas provas: `tests/nfc-resolver-migration.test.mjs` verifica estaticamente a criação do papel sem senha e a ausência de atribuição posterior na migration original; o pgTAP verifica que a credencial operacional não mudou durante o teste, por comparação interna de digest temporário, sem expor seu valor. As asserções de privilégios mínimos permanecem. Essa análise estática não equivale a um novo ensaio de instalação do zero; nenhuma credencial foi alterada neste fechamento.

Resultados desta execução: **142/142 unitários PASS**, **1.676/1.676 pgTAP PASS em 22 arquivos**, lint com saída 0. O pgTAP inclui as 47 asserções do 08F.1. HTTP, typecheck e build mantêm os resultados da execução anterior descrita acima; não foram repetidos porque os ajustes desta rodada se restringiram aos testes SQL, ao novo teste estático e à documentação. Os diagnósticos sanitizados da intermitência HTTP foram preservados, sem correção especulativa.

Após o pgTAP, contagens e resumos agregados de todas as linhas conferidas permaneceram exatamente iguais ao baseline: **10 placas, 9 menus, 18 publicações, 8 assets e 8 registros de objetos do Storage**. Essa comparação comprova preservação dos registros; não é uma nova leitura/verificação binária dos arquivos de imagem no armazenamento. As suítes SQL encerram em rollback e a homologação M3.3 permanece intacta. Sem alteração de regras de negócio, credenciais, aplicação ou migrations nesta rodada.

**Parecer atualizado:** as oito pendências de regressão pgTAP foram resolvidas e a suíte completa passou com a homologação presente. O ciclo funcional HTTP já validado permanece como evidência, com a ressalva da intermitência não reproduzida. Símbolo Google provisório; produção e 08F.2 não autorizados.

## Validação local do 08F.3 (Wi-Fi) — 25/11/2026

- **Migration local:** `20261125000100_nfc_location_wifi.sql`, aplicada com `npx supabase migration up --local`. Pendente no remoto.
- **pgTAP:** `npm run test:db` com 25 arquivos e 1907 testes, saída 0. O `025` tem 97 asserções. No `010`, a lista de funções do executor do resolvedor passou a incluir `nfc_private.resolve_plate_wifi(text)`.
- **Isolamento e HTTP:** `npm run test:rls:api -- --preserve-resolver-credentials` passou. `npm run test:dashboard -- --preserve-resolver-credentials` terminou com saída 0 e 220 PASS, quatro deles do 08F.3. O servidor da porta 3000 foi parado durante o build.
- **Unitários e estáticos:** `npm test` com 195 testes, mais lint e typecheck limpos.
- **Preservação:** fixture M3.3, placa LAB, homologação da cor e demo do demo.visual preservadas. Na demo, só foi publicado o Wi-Fi fictício da "Unidade Centro (fictícia)".

## Conceitos para continuar o projeto — referência histórica da fundação

- **Migration:** arquivo SQL ordenado que registra uma mudança de estrutura e permite repetir a mesma mudança em ambientes diferentes.
- **RLS:** regras aplicadas pelo PostgreSQL a cada linha lida ou modificada, conforme o usuário da requisição.
- **Empresa e vínculo separados:** uma empresa pode ter vários usuários e um usuário pode acessar várias empresas sem duplicar cadastros.
- **Administrador global separado:** administrar a plataforma não é um cargo dentro de uma empresa cliente.
- **Isolamento:** auth.uid() identifica o usuário; o banco cruza esse ID com seus vínculos/papéis. Alterar um UUID na requisição não cria um vínculo. Esse comportamento foi comprovado pelos testes locais desta etapa; o ambiente remoto não foi testado.
- **Frontend não basta:** uma pessoa pode chamar a API diretamente sem abrir a página; por isso grants e RLS precisam proteger os dados no banco.

Referências: [clientes SSR](https://supabase.com/docs/guides/auth/server-side/creating-a-client), [desenvolvimento local](https://supabase.com/docs/guides/local-development), [testes de banco](https://supabase.com/docs/guides/local-development/cli/testing-and-linting), [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security).
