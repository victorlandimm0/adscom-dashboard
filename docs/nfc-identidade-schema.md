# Identidade do menu: especificação técnica do schema (PROPOSTA, 19/11/2026)

**Situação:** especificação. O **incremento M1** foi implementado e aplicado **só localmente** em 20/11/2026 (seção 10). O restante continua sendo especificação.

- Nenhuma migration foi criada ou aplicada.
- Nenhum Storage foi habilitado.
- Nenhuma função, policy, interface ou fluxo público foi alterado.

As decisões de produto estão em [nfc-produto.md](nfc-produto.md#identidade-visual-do-menu-capa-e-foto-de-perfil). As consequências técnicas estão em [nfc-contratos-tecnicos.md](nfc-contratos-tecnicos.md#identidade-do-menu-capa-e-foto-de-perfil). As regras de domínio já testadas estão em [`src/lib/nfc/menu-identity.ts`](../src/lib/nfc/menu-identity.ts).

**Decisões deste incremento (APROVADAS em 19/11/2026):**
1. Menus já publicados sem foto são preservados; a foto de perfil é exigida na **próxima** publicação.
2. Revisões independentes para a identidade padrão e para cada unidade, reutilizando os mecanismos existentes (revisão monotônica, PT409, idempotência por chave e hash).
3. Snapshots imutáveis e publicação atômica preservados.
4. Supabase Storage privado como direção arquitetural, **sujeita à validação de viabilidade** (seção 6).

## 1. Estado atual inspecionado

| Peça | Estado atual | Relevância |
| --- | --- | --- |
| `nfc_menus` (08A/08B) | Rascunho com `draft_revision` (texto, tema, botões), `publication_revision` e `scope_revision` (alcance das placas); trigger `guard_menu` impede revisões regressivas | A identidade precisa de revisões **separadas** de `draft_revision` |
| `nfc_menu_publications` + `nfc_menu_publication_buttons` | Snapshots imutáveis (triggers `deny_menu_publication_mutation`) e checagem do pacote (`check_menu_publication_bundle`) | Ganham as referências de imagem e as substituições por unidade publicadas |
| `nfc_private.publish_menu` (08B, versão vigente) | SECURITY DEFINER; exige `serializable`; confere `draft_revision`, `publication_revision` e `scope_revision`; revalida tudo; PT409/PT422/PT423; idempotência por chave e hash | Recebe as bases de identidade e a validação da foto |
| `locations` | Tenant obrigatório, `unique (organization_id, id)` para FKs compostas | Alvo das substituições por unidade |
| `nfc_plates.location_id` e `nfc_plate_configurations.location_id` | Unidade da placa e unidade histórica **por revisão de configuração** | Base da resolução por unidade e do conjunto de unidades afetadas |
| `nfc_private.resolve_plate` (08C) | Projeta nome, descrição, tema e botões da publicação vigente; **não lê** `location_id` | Precisará projetar a identidade resolvida da unidade da configuração vigente |
| Papéis | `nfc_menu_owner` (rascunho e publicação), `nfc_configuration_owner` (placas e alcance), `nfc_resolver_executor` (só executa `resolve_plate`) | Reutilizados, sem papel privilegiado novo nas consultas comuns |
| Supabase Storage local | `[storage] enabled = false` em `supabase/config.toml` | **Impedimento** para implementar e testar localmente (seção 6) |
| Processamento | `sharp@0.35.5` presente só como dependência **indireta** do Next | Precisa virar dependência direta, com justificativa (seção 6) |
| Postgres local | 17 | Permite `unique nulls not distinct`, caso necessário |

## 2. Menor desenho de banco proposto

Princípios:
- uma migration incremental nova, sem editar migrations históricas;
- `organization_id` obrigatório e FKs compostas em todas as relações (P5);
- RLS ligada e grants mínimos na mesma migration;
- escrita somente por funções do dono técnico.

### 2.1 `public.nfc_identity_assets` (nova)

É a imagem já **processada**. O original nunca é persistido: veja a seção 6.

| Coluna | Tipo / regra |
| --- | --- |
| `id` | `uuid` PK |
| `organization_id` | `uuid not null`, FK para `organizations`; `unique (organization_id, id)` |
| `status` | `READY` ou `RETIRED`. Só ativos `READY` podem ser referenciados em rascunho novo ou publicação |
| `format`, `width`, `height` | da imagem-mestre otimizada |
| `content_sha256` | hash da mestre: deduplicação e caminho imutável |
| `master_object` | caminho no bucket privado (padrão `{organization_id}/{asset_id}/master.{ext}`) |
| `variants` | **PENDENTE**: lista de versões adaptativas. Quantidade e larguras **não homologadas**, por isso não vira coluna fixa nem CHECK numérico agora |
| `created_at`, `created_by` | autoria mínima, sem FK, como nas demais tabelas NFC |
| `unreferenced_since` | `timestamptz null`. Marca o início dos 15 dias; a rotina de limpeza **revalida** antes de excluir |

As FKs `on delete restrict` a partir de rascunhos e publicações tornam a exclusão impossível enquanto houver referência protegida. Essa é a revalidação tolerante a concorrência da decisão 10, garantida pelo próprio banco.

### 2.2 Identidade padrão: colunas em `nfc_menus`

O menor desenho é estender `nfc_menus`, sem tabela nova, e reutilizar o trigger `guard_menu`:

| Coluna | Regra |
| --- | --- |
| `profile_asset_id` | `uuid null`. FK composta `(organization_id, profile_asset_id)` para `nfc_identity_assets` |
| `profile_focus_x`, `profile_focus_y` | `numeric null`, CHECK `between 0 and 1` |
| `profile_zoom` | `numeric null`, CHECK `>= 1`. **Sem teto** até a homologação |
| `cover_asset_id`, `cover_focus_x`, `cover_focus_y`, `cover_zoom` | iguais aos da foto, todos opcionais |
| `identity_revision` | `bigint not null default 1`, monotônica (o `guard_menu` passa a conferir) |
| `identity_updated_at`, `identity_updated_by` | autoria da identidade, separada da autoria do rascunho de botões |

CHECKs de coerência:
- as colunas de enquadramento ficam todas preenchidas se e somente se o ativo correspondente existir;
- o rascunho **pode** ficar sem foto. A obrigatoriedade é verificada só na publicação, como em `identityPublishBlockers`.

### 2.3 Substituições por unidade: `public.nfc_menu_location_identities` (nova)

| Coluna | Regra |
| --- | --- |
| `organization_id`, `menu_id`, `location_id` | PK `(organization_id, menu_id, location_id)`. FKs compostas para `nfc_menus(organization_id, id)` e `locations(organization_id, id)`. Índice por `(organization_id, location_id)` |
| `profile_mode` | `INHERIT` ou `REPLACE` (**sem** `HIDE`: a foto não é ocultável) |
| `profile_asset_id` e o enquadramento da foto | preenchidos se e somente se `profile_mode = 'REPLACE'` |
| `cover_mode` | `INHERIT`, `REPLACE` ou `HIDE` |
| `cover_asset_id` e o enquadramento da capa | preenchidos se e somente se `cover_mode = 'REPLACE'` |
| `revision` | `bigint not null default 1`, **independente por unidade**, monotônica (trigger como `guard_menu`) |
| `updated_at`, `updated_by` | autoria |

A linha **não é apagada** ao voltar a "herdar": ela recebe `INHERIT/INHERIT` e a revisão avança, para que uma conversa concorrente não perca o histórico de revisão. Linha ausente equivale a `INHERIT/INHERIT`, com revisão base 0.

### 2.4 Snapshots imutáveis

`nfc_menu_publications` ganha, por migration incremental:
- `profile_asset_id` e o enquadramento: **nullable**, porque as publicações já existentes ficam sem foto (decisão 1). A obrigatoriedade passa a valer em `publish_menu`, não por CHECK na tabela;
- `cover_asset_id` e o enquadramento: opcionais;
- `identity_revision`: a base de identidade publicada.

Nova tabela `nfc_menu_publication_location_identities`, imutável pelo mesmo trigger de negação:
- uma linha por unidade com substituição **não** `INHERIT/INHERIT` no momento da publicação;
- colunas iguais às de 2.3, mais `publication_id` e a `revision` da unidade publicada;
- FK composta para a publicação.

O `check_menu_publication_bundle` estende a verificação de pacote completo.

### 2.5 Funções (todas com o dono `nfc_menu_owner`, SECURITY DEFINER e `search_path` vazio)

| Função | Comportamento |
| --- | --- |
| `nfc_save_menu_identity(menu_id, base_identity_revision, payload)` | Grava só o padrão. Confere `identity_revision` (PT409) e **não toca** em `draft_revision` |
| `nfc_save_menu_location_identity(menu_id, location_id, base_revision, payload)` | Grava só uma unidade. Confere a revisão daquela linha (0 = inexistente) e verifica que a unidade é da mesma organização |
| `nfc_register_identity_asset(...)` | Registra um ativo `READY` depois do processamento bem-sucedido (seção 6). Revalida a organização e o vínculo do chamador |
| `nfc_publish_menu` (nova assinatura) | Acrescenta `base_identity_revision` e `base_location_identity_revisions jsonb`, detalhados abaixo |
| `nfc_menu_identity_status(menu_id)` | Leitura do editor e da prévia: identidade padrão, unidades, revisões e unidades afetadas, sem expor caminhos de objetos privados |

O que muda em `nfc_publish_menu`:
- recebe `base_identity_revision` e `base_location_identity_revisions jsonb`: o **conjunto exato** de pares unidade/revisão que a prévia mostrou;
- confere esse conjunto (PT409 se divergir);
- exige foto `READY` resolvível para o padrão e para cada unidade afetada (PT422);
- copia o padrão e as substituições para o snapshot na **mesma** transação serializável.

Unidades afetadas: as unidades das configurações **vigentes** em modo MENU que apontam para o menu, mais o padrão para as placas institucionais. O conjunto é coberto pelo `scope_revision` que já existe.

A assinatura antiga (08B) precisa ser revogada ou substituída na mesma migration, como o 08B fez com a do 08A.

## 3. RLS e grants

| Tabela | `authenticated` | `nfc_menu_owner` | Executor público |
| --- | --- | --- | --- |
| `nfc_identity_assets` | SELECT de membro ou ADMIN, sem os caminhos privados (grant por coluna) | SELECT, INSERT e UPDATE (`status`, `unreferenced_since`) com `can_manage` | Nenhum acesso direto |
| `nfc_menus` (colunas novas) | SELECT, policy inalterada | UPDATE só das colunas de identidade com `can_manage` | — |
| `nfc_menu_location_identities` | SELECT de membro ou ADMIN | INSERT e UPDATE com `can_manage` (sem DELETE) | — |
| Snapshots novos | SELECT de membro ou ADMIN | só INSERT com `can_manage` | lidos só dentro de `resolve_plate` (DEFINER) |

O CLIENTE continua sem acesso direto de escrita. As revogações são consultadas no banco, por `can_manage` em cada chamada.

## 4. Resolução pública por unidade (para a etapa de implementação do resolvedor)

`resolve_plate` passa a:
- ler `c.location_id` da configuração vigente;
- devolver, além do que já devolve, a identidade **resolvida**: foto e capa com o enquadramento e a fonte. A regra é a mesma de `resolveIdentity`: placa institucional usa o padrão, a unidade usa a substituição publicada, e "ocultar" e "sem capa" são distintos;
- devolver apenas referências **públicas** de versões publicadas, nunca caminhos privados.

Uma publicação antiga sem foto continua sendo exibida com a inicial do nome, como hoje (decisão 1). O HTML continua `no-store`.

## 5. Concorrência

- **Botões e texto** (`draft_revision`), **identidade padrão** (`identity_revision`) e **cada unidade** (revisão própria) são independentes: editar uma unidade não conflita com editar outra nem com os botões.
- A granularidade no banco é por escopo: padrão, ou cada unidade.
- A combinação mais fina, por parte (foto ou capa), fica no cliente com `mergeIdentity`. Depois de um PT409, o editor recarrega, combina e reenvia; se houver conflito de parte, pergunta ao usuário. Nada é sobrescrito sem ação explícita.
- A publicação trava o conjunto inteiro, com serializable e o conjunto exato de revisões, mantendo a atomicidade.

## 6. Viabilidade de Storage e processamento

| Item | Situação | Comprovação necessária |
| --- | --- | --- |
| Storage local | **Desabilitado** em `config.toml` | Habilitar localmente (alteração de configuração do projeto, sem efeito remoto) e criar o bucket privado por migration ou seed local |
| Bucket privado e policies em `storage.objects` | Não existem | Escrita e leitura só pelo prefixo `{organization_id}/` com vínculo atual (`can_manage`); testes de isolamento com JWT de CLIENTE A/B, como no `test:rls:api` |
| Recepção | Não existe | Server Action ou Route Handler autenticado recebe os bytes e chama `identity-image.ts` (formato real, dimensões, malformação) **antes** de processar. O limite de corpo do Next (`serverActions.bodySizeLimit`, hoje padrão) precisa acompanhar o limite homologado |
| Processamento | `sharp` só indireto | Dependência direta justificada: decodificar, retirar metadados, reorientar, recodificar a mestre e gerar versões. **Em memória**, sem gravar o original, o que atende a "descartar o original após processamento seguro" |
| Hospedagem (Hostinger, Node) | Não comprovada | Binário nativo do `sharp`/libvips no ambiente, memória e tempo por requisição e concorrência. **Sem essa prova, o processamento síncrono no servidor não está aprovado** |
| Limpeza de 15 dias | Não existe | Rotina agendada (onde executar está **PENDENTE**: Hostinger cron, pg_cron ou outro), revalidando referências; exclusão no Storage **depois** de a linha ser apagada |
| Entrega pública | **Decisão técnica pendente** (abaixo) | — |

**Entrega pública: opções** (todas mantêm o HTML `no-store` decidindo, a cada acesso, quais imagens referenciar):

| Opção | Prós | Contras |
| --- | --- | --- |
| A. Bucket **público** separado, com cópias imutáveis por hash, criadas para as versões publicadas | Simples, compatível com CDN e cache imutável, sem chave privilegiada; atende a "versões públicas imutáveis" | Um objeto público continua acessível pelo endereço direto até ser excluído; bloqueio emergencial exige excluir a cópia; a cópia ocorre fora da transação do banco (precisa de compensação) |
| B. Rota do app que valida pelo resolvedor e lê do bucket privado | Revalida a cada acesso | Exigiria credencial de Storage no servidor público (o executor não tem). Usar `service_role` em consulta comum é **proibido** pelo `AGENTS.md`. Mais carga por imagem |
| C. Policy `anon` no Storage condicionada à publicação vigente | Sem cópia | Expõe a Data API/Storage ao anônimo com função DEFINER por objeto, o que contraria a direção P4 (limitação antes do banco) |

**Recomendação técnica:** opção A, com caminhos por hash do conteúdo, cópia idempotente feita **antes** da publicação e uma rotina de compensação para cópias órfãs. **Requer a sua decisão**, porque altera o modelo de exposição e a política de bloqueio emergencial de imagens.

> **Atualizado pela [revisão técnica da seção 9](#9-revisão-técnica-dos-impedimentos-19112026):** o projeto está no plano Free, o que muda a revogação na opção A e acrescenta uma alternativa privada.

A CSP de `/p/{codigo}` passaria de `img-src 'none'` para a origem do bucket público, o que exige revisão de segurança junto com o resolvedor.

## 7. Incompatibilidades e riscos

1. A troca da assinatura de `nfc_publish_menu` quebra o editor atual até ele ser atualizado. Isso exige implementar o banco e o editor no mesmo incremento ou manter compatibilidade temporária.
2. A foto obrigatória só na próxima publicação: o editor precisa avisar os menus publicados sem foto, e a prévia precisa mostrar o bloqueio antes de publicar.
3. A identidade por unidade aumenta o custo de `resolve_plate`, com uma leitura a mais por acesso. Medir com a limitação de taxa ainda pendente.
4. A cópia para o bucket público (opção A) não é transacional com o banco: risco de objeto órfão, mitigado pela limpeza, ou de referência sem objeto, mitigada por copiar **antes** de publicar e validar a existência.
5. A unidade de uma placa pode mudar: a resolução usa a `location_id` da **configuração vigente**, não a da placa, o que mantém o histórico coerente.
6. Excluir uma unidade com substituições é bloqueado por FK `restrict`, de propósito. É preciso decidir o fluxo administrativo.

## 8. Decisões técnicas ainda pendentes

- Limites numéricos (bytes, dimensões, larguras das versões e teto de zoom).
- A opção de entrega pública (seção 6) e o bloqueio emergencial de imagens.
- A prova de viabilidade do `sharp` na hospedagem e onde a limpeza será executada.
- A habilitação do Storage local (configuração do projeto).
- Moderação de imagens: não decidida.
- Os símbolos oficiais das plataformas.

## 9. Revisão técnica dos impedimentos (19/11/2026)

Esta seção é só análise. Nada foi implementado, nenhuma migration foi criada e nenhum Storage foi habilitado.

### 9.1 Evidências coletadas

| Fonte | Evidência |
| --- | --- |
| Supabase MCP (somente leitura) | Projeto `ADSCOM Dashboard` em `sa-east-1`, Postgres 17.6, organização no **plano Free** |
| Documentação Supabase | Smart CDN (invalidação automática ao alterar ou excluir) e purga manual de CDN são do **Pro ou superior**. Sem Smart CDN, um objeto público excluído pode continuar sendo servido **até expirar o cache**; o `cacheControl` padrão é de 1 hora. As transformações de imagem do Storage também são do Pro ou superior |
| Prova local descartável (`sharp` 0.35.5, Windows x64, Node 24.14.1, fora do repositório) | Carrega o binário pré-compilado `@img/sharp-win32-x64` com libvips 8.18.7. Numa imagem sintética de 4000×3000 com EXIF e orientação 6: reorienta, remove EXIF, recodifica em WebP e gera 2 versões em ~0,3 s, com ~12 MB a mais de RSS. Recusa um PNG com mais pixels que o limite de prova (`limitInputPixels`) e um JPEG truncado (`failOn`). A imagem sintética é uniforme e **não representa** o custo de fotos reais |
| `package-lock.json` | Inclui os binários opcionais `@img/sharp-linux-x64` e `@img/sharp-libvips-linux-x64` (e `@img/sharp-wasm32`): o lockfile é portável |
| Documentação do `sharp` | Linux x64 exige **glibc ≥ 2.28** (ou musl ≥ 1.2.5) e CPU com SSE4.2, e a instalação precisa das dependências opcionais habilitadas |
| Documentação da Hostinger | Os planos Business e Cloud executam npm no deploy (sem SSH para npm); a VPS exige configuração manual. Há relatos de falha de carregamento por versão antiga de `libstdc++`/glibc em hospedagem compartilhada |

**Conclusão sobre o `sharp`:** a viabilidade **local** está comprovada. A viabilidade na **hospedagem não está comprovada**, porque não há evidência da glibc nem da `libstdc++` do ambiente, da paridade entre o ambiente de build e o de execução, dos limites de memória e de processos, nem do limite de inodes. Não presumo compatibilidade.

**Prova mínima necessária (exige a sua autorização, por ser externa):** fazer deploy de um app descartável na Hostinger com o mesmo Node (24) e o mesmo `sharp`, que:
1. mostre `process.report.getReport().header.glibcVersionRuntime` e `sharp.versions`;
2. processe uma foto real de celular dentro do limite que vier a ser homologado, medindo o tempo e o RSS.

Alternativas, se falhar:
- `@img/sharp-wasm32` (portável e mais lento, a medir);
- processamento numa Supabase Edge Function. O `sharp` não roda em Deno; seria preciso outra biblioteca, a avaliar;
- transformações do Supabase, que exigem o plano Pro.

### 9.2 Entrega de imagens: comparação revisada

Premissas comuns a todas as opções:
- o HTML de `/p/{codigo}` continua `no-store` e decide, a cada acesso, se referencia uma imagem;
- os endereços são versionados pelo hash do conteúdo, de modo que um conteúdo novo sempre tem um endereço novo.

| Critério | A. Bucket público com cópias imutáveis | B. Proxy do app com bytes no Postgres | D. URLs assinadas curtas, geradas por usuário técnico | C. Policy `anon` no Storage |
| --- | --- | --- | --- | --- |
| Como funciona | Na publicação, o servidor copia as versões publicadas para `pub/{org}/{sha256}/{variante}` | As versões publicadas ficam em uma tabela `bytea`; a rota `/p/{codigo}/i/{sha256}/{variante}` é validada por uma função DEFINER executada pelo `nfc_resolver_executor` | O render do HTML assina URLs de curta duração do bucket privado | Leitura anônima condicionada à publicação vigente |
| Revogação emergencial | **Lenta no plano Free:** depois de excluir o objeto, ele continua até o fim do TTL do CDN e do navegador; sem purga | **Imediata** na origem, a cada requisição. O navegador respeita o `max-age` escolhido | Até o fim da validade da assinatura; excluir o objeto interrompe na origem | Imediata na origem |
| Cache | Muito bom (CDN do Storage) | Sem CDN do Supabase; cache só no navegador ou num proxy na frente do app | Ruim: token único por URL | Médio |
| Desempenho | Melhor | Pior: cada imagem passa pelo app e pelo banco, aumenta o banco (500 MB no Free) e o backup | Uma assinatura por imagem a cada render | Uma função por objeto |
| Privilégios | Escrita no bucket público pelo servidor com o JWT do usuário publicador e policy restrita a `pub/{org}/`; sem chave privilegiada. **Risco:** um membro poderia gravar imagens arbitrárias no próprio prefixo, mitigado por tipos MIME, tamanho do bucket e nome por hash | Só o executor público já existente, com EXECUTE de uma nova função; **nenhuma credencial de Storage** | Credencial de um usuário técnico em Auth, com RLS de leitura só de `pub/`: um novo segredo no servidor | Expõe Storage e a Data API ao anônimo, contrariando P4 |
| Atomicidade com a publicação | A cópia ocorre fora da transação: exige compensação | **Na mesma transação** da publicação | Não se aplica: o bucket privado já tem os objetos | Não se aplica |

**Recomendação:**
- Se a janela de revogação de imagem puder ser igual ao TTL escolhido, a **opção A** é a mais simples e a de melhor desempenho. A janela de exposição depois de um bloqueio passa a ser o `cacheControl` definido (um limite numérico pendente). Uma imagem que passe a ser indesejada continua acessível pelo endereço direto até o TTL expirar, embora deixe de ser referenciada no HTML imediatamente.
- Se a revogação precisar ser **imediata** (conteúdo indevido, ordem de remoção), a **opção B** é a única que atende sem plano pago e sem nova credencial, ao custo de desempenho e de tamanho do banco. Ela também resolve a atomicidade com a publicação.
- A **opção D** só compensa se houver necessidade de privacidade, e as imagens de identidade são públicas por natureza.
- A **opção C** fica descartada.
- Se o projeto migrar para o plano Pro, a opção A ganha purga e Smart CDN, e a revogação passa a ser de até 60 s.

**Decisão sua:** o tempo máximo aceitável para revogar uma imagem pública.

### 9.3 Compatibilidade incremental (migrations, funções, editor, publicações)

| Passo | Conteúdo | Compatibilidade |
| --- | --- | --- |
| M1 (aditivo) | `nfc_identity_assets`; colunas de identidade em `nfc_menus` com `identity_revision`; `nfc_menu_location_identities`; funções de salvar e ler; extensão do `guard_menu`. **Sem** mudança em `nfc_publish_menu` | O editor e a publicação atuais continuam funcionando. A identidade fica no rascunho e não é publicada, nem visível ao público |
| M2 (com o editor no **mesmo** incremento) | Colunas nullable nos snapshots; `nfc_menu_publication_location_identities`; nova assinatura de `nfc_publish_menu` com as bases de identidade, a foto obrigatória e o snapshot; revogação da assinatura do 08B | As publicações existentes ficam intactas, com foto nula. A próxima publicação exige foto. O editor passa a chamar a nova assinatura na mesma entrega |
| M3 (fluxo público, autorização própria) | Projeção da identidade em `resolve_plate` (lendo `c.location_id`), entrega das imagens (opção escolhida em 9.2) e CSP | Publicação sem foto continua mostrando a inicial. `img-src` muda de `'none'` só para a origem escolhida |
| M4 | Limpeza de 15 dias (9.4) | Independente |

Cada passo traz testes pgTAP, `test:rls:api` (CLIENTE A/B, anônimo e revogação) e HTTP no `test:dashboard`, e roda só no Supabase local. Migrations históricas não são editadas.

### 9.4 Limpeza segura após 15 dias

- **O que vira temporário:**
  - ativo `READY` que não está em nenhum rascunho (padrão ou unidade) e **nunca** foi publicado;
  - cópias públicas órfãs (opção A), sem referência de publicação.
- **Uploads com falha não geram arquivos:** o processamento é em memória e o original nunca é gravado.
- **Ativos referenciados por qualquer publicação**, inclusive histórica, **não** são elegíveis, porque a decisão 11 preserva as referências históricas. A retenção de publicações antigas continua sem regra.
- **Marcação:**
  - um trigger `AFTER UPDATE` nos rascunhos grava `unreferenced_since = now()` em um ativo que perdeu a última referência;
  - uma nova referência limpa a marca;
  - a publicação também limpa a marca e torna o ativo permanente.
- **Exclusão, com revalidação no momento:** `delete … where id = $1 and unreferenced_since <= now() - interval '15 days' and not exists (referências em rascunhos e publicações)`. As FKs `restrict` e o bloqueio de chave tornam a corrida com uma gravação de rascunho segura: quem chegar primeiro vence, e a gravação concorrente falha de forma explícita ou a exclusão não ocorre.
- **Storage depois do banco:** os objetos só são removidos **depois** de a linha ser apagada. Falhas entram numa fila de purga idempotente, com nova tentativa. Nunca se apaga objeto com linha viva.
- **Onde executar (PENDENTE):** a parte de banco cabe em `pg_cron`; a remoção no Storage exige uma chamada HTTP ao Storage com uma credencial de escopo restrito ao módulo de limpeza. Essa é a única operação privilegiada do desenho e precisa de autorização explícita, como prevê o `AGENTS.md`.

### 9.5 Exclusão de unidades com substituições

- **Hoje não existe exclusão de unidade:** `locations` não tem grant nem policy de DELETE, e só a FK `organization_id` restringe.
- **Proposta:**
  - as FKs de `nfc_menu_location_identities` e dos snapshots para `locations` ficam `on delete restrict`;
  - uma unidade que aparece em **qualquer** publicação nunca é excluída, porque o histórico é preservado. O caminho futuro é **arquivar**, um estado ainda a decidir;
  - para unidades sem histórico publicado, uma eventual exclusão administrativa futura precisaria primeiro tornar as substituições de rascunho `INHERIT/INHERIT`, com nova revisão, e ainda assim seria bloqueada por placas e configurações que referenciem a unidade (FKs já existentes);
  - nenhum `cascade` em identidade ou histórico.
- **Decisão sua:** só se e quando houver um fluxo de arquivamento de unidades. Esse fluxo não existe nem é necessário para a identidade.

### 9.6 Limites numéricos que ainda exigem decisão

1. Tamanho máximo do arquivo enviado, para capa e foto. Hoje só existem os limites do logotipo (5 MiB).
2. Dimensão máxima de entrada e total de pixels (`limitInputPixels`). A prova usou 4096² só como teste.
3. Dimensões da imagem-mestre (foto e capa).
4. Quantidade e larguras das versões adaptativas.
5. Formato e qualidade de saída (por exemplo, WebP e a qualidade).
6. Teto de zoom do enquadramento.
7. `cacheControl` e `max-age` das imagens públicas, que definem a janela de revogação (9.2).
8. Limite de corpo da requisição de upload no Next (`serverActions.bodySizeLimit`), que deriva do item 1.
9. Os 15 dias de limpeza estão aprovados. Falta o intervalo de execução da rotina.
10. Os limiares dos avisos estéticos não bloqueantes (resolução mínima recomendada, por exemplo).
11. Retenção das publicações históricas (impacta o armazenamento permanente).

### 9.7 Sequência de implementação local recomendada

1. **Autorizar a habilitação do Storage local** em `supabase/config.toml` (alteração de configuração do projeto, sem efeito remoto). Pré-requisito de M1 e dos testes.
2. **M1:** schema aditivo, funções de salvar e ler, triggers de marcação e testes pgTAP e de RLS. Nada aparece para o visitante.
3. **Recepção e processamento locais:** `sharp` como dependência direta, com justificativa; upload autenticado → `identity-image.ts` → processamento em memória → bucket privado → `nfc_register_identity_asset`; testes com fotos reais de amostra.
4. **M2 junto com o editor:** área de identidade, prévia por unidade, publicação conjunta com a foto obrigatória e conflitos combinados com `mergeIdentity`.
5. **Prova na Hostinger** (externa, com autorização), antes de considerar o processamento aprovado.
6. **M3**, com autorização própria: resolvedor, entrega pela opção escolhida e CSP.
7. **M4:** limpeza, depois de definido onde executar e a credencial restrita.

### 9.8 Riscos principais

1. **Hospedagem:** binário nativo, memória e inodes não comprovados (9.1).
2. **Revogação de imagem no plano Free** com bucket público (9.2).
3. **Abuso de upload:** volume e conteúdo. Sem moderação decidida e sem limitação de taxa, que já é uma pendência antes da produção.
4. **Crescimento do banco** na opção B.
5. **Janela entre M2 e M3:** fotos exigidas e publicadas, mas ainda não exibidas ao visitante até o M3. É aceitável se for comunicado.

## 10. Incremento M1 local (20/11/2026)

### 10.1 Decisões aprovadas e pendentes

| Tema | Situação |
| --- | --- |
| Foto obrigatória só na **próxima** publicação; publicações antigas preservadas | APROVADO (19/11). Aplicado no M2 |
| Revisões independentes para a identidade padrão e para cada unidade, reutilizando os mecanismos existentes | APROVADO. **Implementado no M1** |
| Snapshots imutáveis e publicação atômica | APROVADO. Preservados: nada no M1 toca publicações |
| Supabase Storage privado como direção | APROVADO como direção. Storage habilitado **só localmente**; **nenhum bucket** criado no M1 |
| Imagens-mestre privadas e versões otimizadas para entrega pública | APROVADO como direção, **condicionada a um bloqueio emergencial verificável**. A opção de entrega (9.2) segue PENDENTE |
| `sharp` como candidato de processamento | Candidato, sujeito à validação técnica (prova na hospedagem PENDENTE) |
| Limpeza de 15 dias para imagens temporárias elegíveis | APROVADO. **Marcação** implementada no M1; a rotina segue pendente (M4) |
| Retenção física permanente por causa do histórico imutável | **Não assumida.** A elegibilidade de ativos publicados (inclusive históricos) fica para decisão junto com o M2 e o M4 |
| Limites numéricos (9.6), entrega pública, moderação, onde executar a limpeza, arquivamento de unidades | PENDENTES |

### 10.2 O que o M1 criou

Migration: `supabase/migrations/20261120000100_nfc_menu_identity_foundation.sql`, aplicada **só localmente**.

| Estrutura | Conteúdo |
| --- | --- |
| `nfc_identity_assets` | Ativo já processado: caminho da mestre sempre sob `{organization_id}/` (sem `..`), `content_sha256`, formato do conjunto do validador e dimensões positivas. Nasce com `unreferenced_since` preenchido. **Nenhum papel de aplicação insere**: o registro fica para o incremento de upload |
| `nfc_menus` (colunas novas) | Foto e capa opcionais no rascunho, com enquadramento (foco 0..1, zoom ≥ 1, sem teto), `identity_revision` própria, `identity_updated_at` e `_by`, e FKs compostas `restrict` para os ativos. O `guard_menu` passa a impedir regressão de `identity_revision` |
| `nfc_menu_location_identities` | Por menu e unidade: foto `INHERIT` ou `REPLACE`, capa `INHERIT`, `REPLACE` ou `HIDE`, revisão própria. Linha nunca apagada (trigger), chaves imutáveis, FKs compostas `restrict` para menu, unidade e ativos |
| Marcação de referência | Triggers mantêm `unreferenced_since`: preenchido quando o ativo perde a última referência de rascunho, limpo quando é referenciado de novo. As FKs `restrict` impedem apagar um ativo referenciado |
| Funções | `nfc_save_menu_identity`, `nfc_save_menu_location_identity` (base 0 cria) e `nfc_menu_identity_status`: wrappers INVOKER e corpos DEFINER do `nfc_menu_owner`, com `search_path` vazio, serializable na escrita e códigos 42501/22023/PT409/55000. A leitura nunca expõe caminho privado, hash ou autoria |
| RLS e grants | Leitura só para CLIENTE vinculado ou ADMIN. O `authenticated` não lê `master_object`, `content_sha256`, `created_by` nem `unreferenced_since`. Nenhuma escrita direta. `anon`, `service_role` e `nfc_resolver_executor` sem acesso. O dono dos menus tem só o necessário e **continua sem acesso a `locations`** (M5 preservado; a unidade é validada pela FK composta) |

**Compatibilidade:** `nfc_save_menu_draft`, `nfc_publish_menu` (08B), `nfc_menu_draft_status`, o resolvedor e as publicações ficaram inalterados. Botões e identidade usam revisões independentes. Publicar não altera a revisão de identidade.

### 10.3 Verificação

- pgTAP: `supabase/tests/database/015_nfc_menu_identity.test.sql`, com 124 asserções. A suíte completa `npm run test:db` passa com 15 arquivos e 1.366 asserções.
- Durante o desenvolvimento, os testes encontraram dois defeitos, já corrigidos:
  1. um CHECK com brecha de `NULL` (`NULL BETWEEN …` era aceito);
  2. um grant de leitura de `locations` ao dono dos menus, que violava a decisão M5 (teste 011).
- Os resultados de `test:rls:api`, `test:dashboard`, lint, typecheck e `npm test` estão no relatório do incremento.

### 10.4 Pendente para os próximos incrementos

- **Upload e registro de ativos:** bucket privado, policies de Storage, função de registro, processamento e limites.
- **M2:** snapshots, foto obrigatória na publicação e referências de publicação na marcação e na elegibilidade.
- **M3:** resolvedor e entrega pública.
- **M4:** rotina de limpeza.

## 11. Incremento M1.5 local: armazenamento privado e processamento (20/11/2026)

### 11.1 Entregue (só no ambiente local)

| Peça | Conteúdo |
| --- | --- |
| `sharp` 0.35.5 | Dependência **direta** com versão exata, a mesma que o Next já trazia indiretamente. Finalidade: decodificar, reorientar, remover metadados e recodificar as imagens de identidade |
| `src/lib/nfc/identity-processing.ts` | Processamento **em memória**, nesta ordem: tamanho → formato real e cabeçalho (`identity-image.ts`, sem decodificar) → dimensões e total de pixels do cabeçalho → decodificação limitada (`limitInputPixels`, `failOn: warning`, quadro único, formato do decodificador igual ao do cabeçalho) → orientação EXIF aplicada → redimensionamento sem ampliar → nova codificação (remove EXIF, XMP, IPTC e a marca de orientação) → `sha256` do conteúdo gerado. O original nunca é gravado nem devolvido. **Os limites são obrigatórios e não têm valor padrão**, porque os valores de produto estão pendentes (11.3) |
| Migration `20261120000200_nfc_identity_storage.sql` | Bucket **privado** `nfc-identity-masters`, com tipos limitados a WebP, PNG e JPEG (o conjunto do validador) e `file_size_limit` **nulo** (pendente). A única policy é de **leitura**: CLIENTE vinculado à empresa do primeiro segmento do caminho, ou ADMIN, e só no padrão `{organization_id}/{asset_id}/{arquivo}`. **Nenhuma policy de gravação**: ninguém da aplicação grava (11.2) |
| `config.toml` | Storage local já habilitado no M1; sem alteração nova |

**Testes:**
- `tests/nfc-identity-processing.test.mjs`, 6 testes. Escritos antes do módulo e vermelhos sem ele. Cobrem: recusas antes de decodificar, decodificação corrompida, orientação e remoção de metadados, saída sem ampliar, transparência, formato configurável, hash e determinismo.
- `supabase/tests/database/016_nfc_identity_storage.test.sql`, 22 asserções. Escrito antes da migration. Cobre: bucket privado, isolamento de leitura entre A e B, ADMIN, usuário sem vínculo e anônimo; gravação recusada para CLIENTE, ADMIN e anônimo; nenhum papel insere em `nfc_identity_assets`.
- Prova adicional pela API HTTP do Storage local (script descartável, fora do repositório): envio `anon` e `authenticated` recusados por RLS, URL pública inexistente (bucket privado) e listagem anônima vazia.

### 11.2 Decisão técnica BLOQUEANTE: quem grava a imagem-mestre

**Problema:** tudo o que o servidor faz com o JWT do usuário, o navegador também pode fazer com o mesmo JWT. Se membros autenticados puderem gravar no bucket, um cliente pode enviar o arquivo **original** direto pela API do Storage e contornar o processamento obrigatório (decisões 8 e 9). O banco não consegue decodificar a imagem para conferir. Garantir que só imagens processadas entrem exige uma credencial de gravação que **só o servidor** tenha. Até a decisão, a gravação fica fechada para todos.

| Opção | Como funciona | Privilégio exposto se a credencial vazar | Custo operacional |
| --- | --- | --- | --- |
| A. Chave secreta do projeto num módulo exclusivo do servidor | O servidor revalida a autorização com o JWT do usuário e grava com a chave secreta (que ignora RLS) | **Total**: a chave secreta ignora toda a RLS do projeto | Baixo |
| **B. Usuário técnico de Auth** com policy de INSERT só no bucket das mestres | O servidor autentica o usuário técnico (segredo só no servidor) e grava; a policy aceita só esse usuário e só o padrão de caminho | **Restrito**: inserir objetos no bucket das mestres | Médio: criar o usuário técnico em cada ambiente, guardar o identificador num registro privado de configuração, girar o segredo |
| C. Edge Function com processamento próprio | Upload para a função, que processa e grava | Depende da credencial da função | Alto: o `sharp` não roda em Deno, então outra biblioteca seria necessária |
| D. Membros gravam com o próprio JWT | — | — | **Rejeitada**: permite contornar o processamento |

**Recomendação: B (menor privilégio).** O registro do ativo seria feito por uma função DEFINER chamada com o JWT do usuário. Ela revalida `can_manage`, confirma que o objeto existe no bucket (só o servidor pode tê-lo criado) e copia tamanho e tipo dos metadados do objeto, sem confiar no que o cliente informar. Criar o usuário técnico, mesmo só localmente, e o segredo correspondente exigem a sua autorização.

### 11.3 Proposta de limites (NÃO fixados no código nem no banco)

| Limite | Proposta | Fundamento |
| --- | --- | --- |
| Tamanho do arquivo enviado (capa e foto) | **10 MiB** | Fotos JPEG de celular com 12 a 24 MP costumam ter de 2 a 8 MB. Os 5 MiB do logotipo recusariam parte delas |
| Dimensão máxima por lado | **8192 px** | Cobre sensores de 48 MP (cerca de 8064×6048) |
| Total de pixels (`limitInputPixels`) | **50 MP**, condicionado a medir a memória na hospedagem | Cobre os 48 MP. Se a hospedagem não suportar, recuar para **25 MP** (cobre os 24 MP padrão de aparelhos atuais). O JPEG é reduzido já na decodificação, o que diminui o pico, mas falta medir |
| Lado maior da mestre: **foto** | **1024 px** | A foto aparece com cerca de 100 px CSS (v4c); em telas 3x são ~300 px, e a folga permite reenquadrar com zoom |
| Lado maior da mestre: **capa** | **2560 px** | Celular de 430 px CSS em 3x são ~1290 px; desktop com capa limitada a 64rem em 2x são ~2048 px, mais folga para enquadramento |
| Formato e qualidade da mestre | **WebP, qualidade 82** | Suportado por todos os navegadores atuais (Safari 14 ou mais novo), com transparência e arquivos menores |
| Teto de zoom do enquadramento | **4×** | Acima disso, uma mestre de 1024 px ficaria com menos de 256 px efetivos (pixelada) |
| `file_size_limit` do bucket | **5 MiB** (trava de segurança da **saída** processada) | Uma mestre WebP de 2560 px em qualidade 82 tende a ficar abaixo de 1 MB |
| `serverActions.bodySizeLimit` | **11 MB** | Deriva dos 10 MiB mais a sobrecarga do formulário |
| Versões adaptativas e cache | Decidir com a entrega (M3) | Dependem da opção de entrega (9.2) |

Os testes usam valores próprios de teste, explicitamente marcados como tal.

### 11.4 Riscos e pendências

- **iPhone e HEIC:** o iPhone grava fotos em HEIC por padrão, e HEIC não está no conjunto aprovado. Em geral, o Safari converte para JPEG no envio por `<input type="file">`, mas isso precisa ser confirmado em aparelho real (checklist da v3).
- **Hospedagem:** o `sharp` continua sem prova na Hostinger (seção 9.1). O binário de Linux está no lockfile, mas a glibc e a memória do ambiente não foram comprovadas.
- **`npm audit`:** a instalação mostrou um aviso de vulnerabilidades. É preciso verificar se é preexistente; o `sharp` não traz dependências além dos binários `@img`.
- **Ainda não implementados:** registro do ativo, upload pela aplicação, pré-visualização autenticada, entrega pública e limpeza.

## 12. Gravação segura: identidade técnica restrita (desenho e prova local, 20/11/2026)

**Direção APROVADA:** uma identidade técnica dedicada ao servidor, com privilégio mínimo, no lugar de uma chave administrativa (11.2, opção B).

**Nada definitivo foi criado:**
- nenhuma credencial técnica;
- nenhuma policy ou migration;
- nenhum endpoint de upload.

A prova usou fixtures **descartáveis** (usuários de teste com senha aleatória nunca exibida, policies e bucket temporários), removidas ao final. A base local foi conferida como idêntica antes e depois.

### 12.1 Como a identidade técnica funciona no Supabase (comprovado pela API real do Storage local)

- A API do Storage autoriza por JWT. Uma chave customizada exigiria assinar tokens com o segredo de JWT do projeto, um segredo administrativo, por isso foi **descartada**.
- O caminho de menor privilégio é um **usuário de Auth comum** (o "gravador"):
  - autentica por senha **só no servidor** e recebe um JWT `authenticated`;
  - **não tem vínculo** com nenhuma empresa nem papel global;
  - as policies de `storage.objects` liberam **apenas** o que ele precisa.
- Todas as 26 policies que alcançam `authenticated` no banco exigem vínculo ou ADMIN, e todas as RPCs expostas validam isso no banco. Sem vínculo, o gravador não alcança nada fora do Storage.

**Prova local (`prova-gravador.mjs`, descartável, fora do repositório): 31 PASS, 0 FAIL.**

| O gravador… | Resultado |
| --- | --- |
| Grava no bucket das mestres, no padrão `{org}/{asset}/master.ext` | Permitido. O Storage registra `owner_id`, tipo e tamanho; os metadados enviados ficam em `user_metadata` |
| Sobrescreve (upsert), grava fora do padrão, grava em outro bucket, move ou renomeia | **Negado** |
| Cria, altera (torna público) ou apaga bucket; acessa a administração do Auth | **Negado** |
| Lê ou lista objetos | Só os **próprios objetos ainda órfãos** (sem registro); objetos registrados, **negado** |
| Apaga objeto registrado / apaga o próprio órfão | **Negado** / permitido |
| Lê `organizations`, `organization_members`, `nfc_menus`, `nfc_identity_assets`, `locations` ou `nfc_plates`; executa `nfc_create_menu`; cria empresa | **Negado** (vazio ou erro) |

| Cliente autenticado e anônimo | Resultado |
| --- | --- |
| CLIENTE grava, inclusive no próprio prefixo | **Negado**: não há como contornar o processamento |
| CLIENTE lê a mestre da própria empresa | Permitido (pré-visualização futura) |
| CLIENTE apaga a mestre; anônimo lê | **Negado** |

**Achados da prova (regras para a implementação):**
1. **A exclusão pela API do Storage exige também leitura (SELECT) do objeto.** Por isso o gravador precisa de leitura **somente dos próprios órfãos**, que é o mínimo para limpar sem chave administrativa.
2. **Uma policy em `storage.objects` não pode consultar tabelas que o papel que faz a chamada não lê.** Uma subconsulta em `nfc_identity_assets.master_object`, coluna que `authenticated` não lê, fez a avaliação falhar e derrubou até leituras legítimas, como a do cliente. Use função `SECURITY DEFINER` mínima, com `search_path` vazio e retorno booleano (por exemplo, "objeto registrado?").
3. Conceder ao dono técnico leitura mínima de `storage.objects` (`bucket_id`, `name`, `owner_id`, `metadata`, `user_metadata`) é viável, conforme testado em transação revertida. Isso permite que o registro confirme o objeto sem confiar no cliente.

### 12.2 Desenho recomendado

| Peça | Especificação |
| --- | --- |
| Gravador | Um usuário de Auth por ambiente, criado manualmente por humano autorizado; local por script de preparação. E-mail e senha em variáveis **só do servidor** (por exemplo `NFC_IDENTITY_WRITER_EMAIL` e `NFC_IDENTITY_WRITER_PASSWORD`), nunca `NEXT_PUBLIC_*`, nunca em log. Sessão em memória, com renovação; falha fecha o upload |
| Registro do gravador | Tabela privada `nfc_private.identity_storage_writers(user_id)` preenchida por ambiente, porque o identificador do usuário difere. Função DEFINER `nfc_private.is_identity_storage_writer()` usada pelas policies |
| Proteção contra elevação | Triggers que **recusam** colocar um gravador em `organization_members` ou `user_global_roles`. A administração vincula usuários por UUID, e um vínculo acidental daria ao gravador as permissões de membro |
| Policies do bucket | INSERT: só gravador e só no padrão. SELECT e DELETE do gravador: só objetos próprios **sem registro**. SELECT de membro ou ADMIN: a que já existe. **Nenhum** UPDATE: sem upsert ou move |
| Registro do ativo | `nfc_register_identity_asset(organization_id, asset_id)`, chamado com o **JWT do usuário**. DEFINER do `nfc_menu_owner`; revalida `can_manage` (revogação consultada no banco); exige que o objeto exista em `{org}/{asset}/master.ext`, com `owner_id` de um gravador; copia formato, tamanho, `sha256`, largura e altura **dos metadados do objeto**, nunca do pedido; idempotente pelo `asset_id` |

**Fluxo de upload** (o endpoint fica para o próximo incremento):
1. **Autenticação:** a Server Action exige sessão (`getUser`).
2. **Autorização prévia** com o JWT do usuário (`can_manage` da empresa).
3. **Processamento em memória** (`processIdentityImage`, com os limites homologados). Uma recusa termina aqui, sem persistir nada.
4. **Identificador gerado no servidor:** o `asset_id` e o caminho `{org}/{asset}/master.webp`.
5. **Gravação pelo gravador**, sem upsert, com `x-metadata` contendo `sha256`, `width` e `height`. Se falhar, nada fica persistido.
6. **Registro** com o JWT do usuário. Se falhar (autorização revogada no intervalo, rede, conflito), a mesma ação apaga o objeto, que ainda é órfão do gravador. Se essa exclusão também falhar, a varredura de órfãos remove depois.
7. O editor salva a identidade com `nfc_save_menu_identity` (M1).

**Órfãos e limpeza, sem chave administrativa:**
- (a) **Objeto gravado e não registrado:** compensação imediata e uma varredura periódica feita pelo gravador, só sobre objetos mais antigos que uma idade mínima. A idade mínima é PENDENTE; a proposta é 24 h.
- (b) **Ativo registrado e nunca referenciado:** depois dos 15 dias de `unreferenced_since`, a rotina do M4 apaga a linha. O objeto vira órfão e cai em (a).
- (c) **Ativos de publicações:** a retenção física não é assumida e continua pendente.

**Falhas tratadas:** Storage indisponível; banco indisponível depois da gravação; envio duplicado (um `asset_id` por pedido e registro idempotente); token expirado (renovação); credencial do gravador inválida (o upload fica indisponível e o restante do sistema segue funcionando).

### 12.3 Riscos residuais

- **Vazamento da credencial do gravador.** Permite gravar objetos no bucket das mestres em qualquer prefixo (abuso de espaço) e apagar órfãos. **Não** permite registrar ativos para empresas que o invasor não gere, ler mestres registradas, alterar banco, buckets, Auth ou dados de negócio. Mitigações:
  - limite de tamanho do bucket (pendente);
  - varredura de órfãos;
  - rotação da senha;
  - limitação de taxa (pendência geral antes da produção).
- **O gravador é um usuário de Auth comum:** com a sessão, pode trocar a própria senha ou o e-mail. Isso causaria negação de serviço do upload, sem escalada. Mitigação: rotação e monitoramento. No remoto, considerar a confirmação segura de troca de e-mail.
- **Elevação acidental por vínculo:** evitada pelos triggers de proteção.
- **Criar o gravador no remoto** é uma alteração de Auth: exige autorização específica (`AGENTS.md`).

### 12.4 Limites

- Os limites aprovados do **logotipo** foram preservados sem alteração: `validateLogoImage`, com 5 MiB, 4096 × 4096 e exibição em 512.
- Os valores propostos para capa e foto (11.3) **não** foram fixados.
- O tamanho máximo do bucket continua nulo. O limite global do Storage local vem do `config.toml`.

### 12.5 npm audit (20/11/2026)

- **Produção** (`npm audit --omit=dev`): **0 vulnerabilidades**.
- **Desenvolvimento:** 7 avisos "moderate", todos de **um** alerta, `minimatch` (GHSA-g3hv-75wg-m249, negação de serviço em padrões glob), na cadeia `eslint-config-next` → `typescript-eslint`.
- **Relevância para o incremento:** nenhuma.
  - Não roda em produção nem processa entrada de usuário.
  - Já existia antes: o lockfile do HEAD já tinha o `sharp` 0.35.5 como dependência indireta.
  - Não tem relação com o `sharp`.
- **Correção:** existe atualização (`npm audit fix`), mas mexe na cadeia do ESLint e fica como tarefa à parte.

### 12.6 Próximo incremento proposto (M1.6, local, sujeito a aprovação)

1. Migration com o registro de gravadores, os triggers de proteção, as policies do bucket (com as funções DEFINER), a leitura mínima de `storage.objects` pelo dono técnico e `nfc_register_identity_asset`.
2. pgTAP e um teste HTTP no harness local (como a prova, mas versionado).
3. Gravador **local** criado pelo script de preparação do ambiente.
4. Server Action de upload, só depois e com os limites homologados.

## 13. Incremento M1.6 local: gravador técnico restrito e registro do ativo (20/11/2026)

**Decisões aprovadas aplicadas:**
- identidade técnica dedicada do Supabase Auth, sem vínculo empresarial nem papel global;
- privilégio mínimo no bucket privado `nfc-identity-masters`;
- associação do gravador a empresas ou papéis globais impedida no banco;
- limpeza dos próprios objetos não registrados;
- **24 h** como idade mínima inicial para identificar órfãos, **sem** rotina periódica;
- **sem** `service_role` no fluxo normal.

Tudo foi feito **só no ambiente local**, sem reset. Fora do escopo: endpoint de upload, editor, entrega pública, resolvedor, Pix, Wi-Fi e barra P3.

### 13.1 Entregue

| Peça | Conteúdo |
| --- | --- |
| Migration `20261120000300_nfc_identity_writer.sql` (aditiva) | Ver 13.2 |
| `scripts/setup-local-identity-writer.mjs` (`npm run db:writer:local`) | Preparação **idempotente e só local**. Recusa Docker remoto, URL fora de `127.0.0.1:54321` e `.env.local` apontando para outro projeto. Reaproveita o gravador quando o login de `.env.local` funciona; senão cria um usuário de Auth com e-mail e senha aleatórios (publishable key, sem `service_role`), grava `NFC_IDENTITY_WRITER_EMAIL`/`NFC_IDENTITY_WRITER_PASSWORD` **só** em `.env.local` (ignorado pelo Git), registra o usuário em `nfc_private.identity_storage_writers` e confere login, registro e ausência de vínculo e papel. Não imprime senha, token nem erro do SDK |
| `.env.example` | As duas variáveis, vazias e comentadas como **somente servidor** |
| `supabase/tests/database/017_nfc_identity_writer.test.sql` | 56 asserções, escritas antes da migration |
| `scripts/test-nfc-identity-writer-api.mjs` | Módulo HTTP do harness (`npm run test:rls:api`), 8 cenários; gravador próprio da execução, removido na limpeza |
| `016_nfc_identity_storage.test.sql` | A asserção "única policy do bucket" passou a "policy de membro/ADMIN só de leitura" e "nenhum UPDATE de `authenticated`" |

### 13.2 Banco (migration `20261120000300`)

- **Dono técnico dedicado** `nfc_identity_storage_owner`: sem login, sem `BYPASSRLS`, sem herança. É separado do `nfc_menu_owner` (que seguia o 12.2) para que o dono dos menus não ganhe acesso ao Storage; M5 e M1 continuam iguais. Ele recebe:
  - os helpers `request_uid`, `is_global_admin`, `is_current_member` e `can_manage`;
  - leitura **só das linhas do chamador** em `organization_members` e `user_global_roles`;
  - em `nfc_identity_assets`, leitura de `id`, `organization_id`, `master_object`, `format`, `width` e `height`, e INSERT com policy `can_manage(organization_id)` e `created_by = request_uid()`;
  - em `storage.objects`, leitura de `bucket_id`, `name`, `owner_id`, `metadata`, `user_metadata` e `created_at`, e UPDATE **só** de `last_accessed_at`, **só** nas mestres.
- **Registro de gravadores** `nfc_private.identity_storage_writers(user_id)`: nenhum papel de aplicação lê ou escreve; é preenchido pelo proprietário na preparação do ambiente.
- **Travas contra elevação** (erro `23514`):
  1. Trigger INVOKER no registro: quem já tem vínculo ou papel global não vira gravador.
  2. Trigger DEFINER em `organization_members` e `user_global_roles`: o gravador não recebe vínculo nem papel, nem por INSERT nem por UPDATE de `user_id`. A tela de administração, que vincula por UUID, também é barrada.
- **Policies do bucket** para `authenticated`:
  - INSERT: só o gravador e só no caminho `{uuid}/{uuid}/master.(webp|png|jpg)`;
  - SELECT e DELETE do gravador: **só os próprios objetos ainda não registrados**, o mínimo que a API exige para excluir;
  - a leitura de membro/ADMIN do M1.5 continua igual;
  - **nenhum** UPDATE, portanto sem upsert nem move.

  As policies usam funções DEFINER booleanas, conforme o achado 12.1(2): `is_identity_storage_writer()` e `identity_object_registered(text)` (VOLATILE).
- **`public.nfc_register_identity_asset(organization_id, asset_id)`**: wrapper INVOKER e SERIALIZABLE, chamado com o **JWT do usuário**. O corpo, DEFINER do dono técnico:
  - revalida `can_manage` no banco (revogação vale com JWT antigo);
  - exige **exatamente um** objeto `{org}/{asset}/master.ext` cujo `owner_id` seja um gravador registrado;
  - confere o tipo pelo Storage (`metadata.mimetype`, coerente com a extensão) e o tamanho > 0;
  - valida a **forma** dos metadados declarados (`sha256` hexadecimal de 64 caracteres; largura e altura inteiras e positivas), com comparações NULL-seguras;
  - grava formato (do Storage), caminho e autoria (`created_by` = chamador);
  - é idempotente pelo `asset_id` (`IDEMPOTENT_REPLAY`). O mesmo `asset_id` com outro caminho devolve `22023`; corrida de inserção devolve `PT409`.
  - Códigos: `42501` negado, `22023` pedido ou objeto não registrável, `55000` isolamento insuficiente.
- **`public.nfc_identity_orphan_candidates()`**: somente o gravador. Lista objetos de gravador sem registro e com `created_at` acima de **24 h**. Não apaga nada e não agenda nada.
- **Prova de processamento:** o objeto só é aceito se foi gravado pela credencial do gravador, que existe **só no servidor** e só grava depois de `processIdentityImage`. Os metadados declarados (`sha256`, largura e altura) **não** são prova: são dados descritivos validados quanto à forma. Formato e tamanho vêm do Storage.

### 13.3 Achados da implementação (corrigidos com teste vermelho antes)

1. **Corrida entre registro e exclusão do órfão.**
   - Uma trava só de bloqueio (`FOR SHARE`) **não** protege. A exclusão pela API do Storage que já tinha passado pela policy espera a trava e apaga sem reavaliar.
   - O teste HTTP determinístico (registro segurado no `psql` e exclusão pela API) reproduziu o erro: objeto apagado e ativo registrado.
   - **Correção:** o registro "toca" a linha do objeto (`last_accessed_at`), o que cria uma nova versão. A exclusão concorrente então reavalia a policy (EvalPlanQual) e enxerga o registro confirmado; se a exclusão veio antes, o registro falha por serialização.
   - **Efeito colateral aceito:** `last_accessed_at` e `updated_at` do objeto mudam no registro.
2. **Metadados sem as chaves (`{}`).** A validação com `<>` virava NULL e não recusava; só a restrição `NOT NULL` da tabela barrava, com o código errado. **Correção:** comparações com `IS DISTINCT FROM` e `coalesce`.

### 13.4 Resultados (20/11/2026, Supabase local)

| Suíte | Resultado |
| --- | --- |
| `npm run test:db` (17 arquivos) | **1445 PASS**, 0 falhas (017: 56; 016: 23) |
| `npm run test:rls:api` | **94 PASS** (8 do M1.6), em 3 execuções seguidas; fixtures removidas |
| `npm test` | **103 PASS** |
| `npm run lint` / `npm run typecheck` | 0 avisos / 0 erros |
| `npm run test:dashboard` | **Não executado:** havia um `next dev` ativo nesta pasta (a pré-visualização desta sessão; ver 14.7), e a suíte não pode rodar ao mesmo tempo. O M1.6 não altera telas, rotas nem o resolvedor |

Os cenários HTTP do M1.6 cobrem:
- **escalada:** ADMIN não vincula o gravador (`23514`), papel global negado, usuário vinculado não vira gravador;
- **gravador:** upsert, caminho fora do padrão, tipo fora do bucket, move e bucket público negados; não lê tabelas de negócio; não registra;
- **isolamento:** CLIENTE e ADMIN não gravam; B, sem vínculo e anônimo não leem nem registram; CLIENTE não lista órfãos;
- **registro:** casos válidos e recusas;
- **concorrência:**
  - 8 registros simultâneos resultam em 1 `COMMITTED`;
  - registro segurado contra exclusão: o objeto registrado é preservado;
  - 6 rodadas de exclusão e registro simultâneos nunca deixam ativo sem objeto;
- **órfãos:** candidato só depois de 24 h e só sem registro; o próprio gravador apaga.

Base local depois do incremento: 3 empresas, 1 menu (demo preservado), 0 ativos, 0 objetos e 1 bucket. Os 4 usuários são os 3 anteriores mais o gravador local, sem vínculo.

### 13.5 Riscos residuais e pendências

- Os riscos do 12.3 continuam: vazamento da credencial do gravador, troca da própria senha ou e-mail, e criação no remoto, que exige autorização específica.
- `file_size_limit` do bucket continua nulo, e os limites de capa e foto (11.3) continuam **não fixados**.
- Uma exclusão concluída pelo banco e não pelo arquivo, por falha do Storage, pode deixar um arquivo físico sem linha. Isso não é coberto aqui.
- Rotina periódica de limpeza, retenção de ativos de publicações e a regra dos 15 dias (M4) continuam pendentes.
- **Próximo incremento sugerido:** Server Action de upload (sessão → `can_manage` → `processIdentityImage` → gravação pelo gravador → registro → compensação), depois de fixar os limites de 11.3.

## 14. Incremento M1.7 local: upload seguro da imagem de identidade (20/11/2026)

Feito **só no ambiente local**, sem reset, sem commit e sem alteração remota. Fora do escopo: entrega pública, moderação, bloqueio emergencial, editor, Pix, Wi-Fi, barra P3 e resolvedor. O modelo de menor privilégio do M1.6 foi preservado: mesmo dono técnico, mesmas policies e nenhuma `service_role`.

### 14.1 Avaliação dos limites de 11.3 e compatibilidade com o logotipo

**Medição local** (`sharp` 0.35.5, Windows, imagem de ruído como pior caso de compressão, saída WebP 82):

| Entrada | Mestre | Pico de memória adicional | Tempo | Saída |
| --- | --- | --- | --- | --- |
| JPEG 4096 × 4096 | 1024 | ~24 MiB | 0,25 s | 0,6 MiB |
| PNG 4096 × 4096 | 2560 | ~118 MiB | 1,2 s | 3,7 MiB |
| PNG 2560 × 2560 (ruído) | 2560 | ~132 MiB | 1,0 s | **4,3 MiB** |
| 4 × JPEG 4096 × 3072 em paralelo | 2560 | **~328 MiB** | 0,8 s | 2,7 MiB |
| JPEG 8064 × 6048 (proposta de 48 MP) | 2560 | ~74 MiB | 0,9 s | 2,4 MiB |
| PNG 8064 × 6048 (proposta de 48 MP) | 2560 | **~220 MiB** | 1,7 s | 2,4 MiB |

**Incompatibilidade com o logotipo:** a proposta de 11.3 (10 MiB, 8192 px e 50 MP) **excede** os limites já aprovados do logotipo (5 MB, 4096 × 4096). Os dois conjuntos não se aplicam ao mesmo tempo sem uma nova decisão de produto. **Resolução adotada:** a entrada fica **exatamente** nos limites aprovados do logotipo. Nenhum limite de entrada novo foi criado, e a ampliação fica como decisão sua (14.6).

### 14.2 Limites efetivamente adotados no M1.7

| Limite | Valor | Onde |
| --- | --- | --- |
| Arquivo enviado (foto e capa) | **5 MiB**, igual a `logoImageLimits.maxBytes` | `identity-upload.ts`; a action recusa pelo tamanho declarado antes de ler o arquivo |
| Dimensão por lado | **4096 px**, igual a `logoImageLimits.maxDimension` | Recusado pelo cabeçalho, antes de decodificar |
| Total de pixels (`limitInputPixels`) | **16.777.216** (4096²) | Cabeçalho e decodificador |
| Formatos de entrada | PNG, JPEG e WebP de quadro único (aprovados) | Validador e decodificador |
| Mestre da **foto** | **1024 px** no lado maior, sem ampliar | Proposta de 11.3 |
| Mestre da **capa** | **2560 px** no lado maior, sem ampliar | Proposta de 11.3 |
| Formato da mestre | **WebP, qualidade 82** | Proposta de 11.3; o bucket aceita só `image/webp` |
| Teto da mestre e `file_size_limit` do bucket | **5 MiB** | Módulo (`OUTPUT_TOO_LARGE`) e bucket (migration `20261120000400`). O pior caso medido foi 4,3 MiB |
| `serverActions.bodySizeLimit` | **6 MiB** (5 MiB mais o formulário) | `next.config.ts`. O padrão de 1 MB recusaria a entrada aprovada |
| Concorrência por processo | **2** processamentos ao mesmo tempo e **1** por usuário; sem fila (`BUSY`) | `identityUploadGate`. Pico estimado ~260 MiB |
| Cache do `sharp` | Padrão, sem mudança | — |

Os valores de **mestre** (1024, 2560 e WebP 82) vêm da proposta técnica de 11.3 e não vieram de homologação de produto. São fáceis de trocar: ficam num único objeto congelado e não afetam o banco.

### 14.3 Riscos de processamento e como foram tratados

- **Memória:**
  - os limites de entrada são verificados no cabeçalho, sem decodificar;
  - `limitInputPixels` repete a checagem no decodificador;
  - a vaga por processo limita os picos;
  - a action recusa pelo `File.size` antes de ler o arquivo.
  
  O Next.js ainda carrega até 6 MiB do corpo por requisição em memória.
- **Imagens malformadas:** `failOn: 'warning'`, formato do decodificador igual ao do cabeçalho e um só quadro. Um JPEG truncado é recusado sem objeto.
- **Bombas de descompressão:** um PNG com cabeçalho de 20000 × 20000 (400 MP) e ~50 KB é recusado pelo cabeçalho em milissegundos, sem decodificar. Uma imagem de 4096 × 4096 de cor única é aceita: são 16,7 MP com memória limitada.
- **Concorrência de uploads:** as vagas protegem a memória. Cada pedido recebe um `asset_id` novo, a gravação é sem upsert e o registro é idempotente e serializável (M1.6).
- **Formatos fora do conjunto:** SVG, GIF e APNG/WebP animado são recusados. **HEIC** continua dependendo do teste em iPhone real (11.4).

### 14.4 O registro não depende só do que o gravador declara

O M1.6 exigia o objeto gravado pelo gravador, com formato e tamanho vindos do Storage. O M1.7 acrescenta o **vínculo com o conteúdo armazenado**:
- o servidor declara `md5` e `bytes` da mestre que processou;
- o banco exige `md5` igual ao **`eTag` calculado pelo Storage** (MD5 do conteúdo num envio único) e `bytes` igual ao **`size` calculado pelo Storage**;
- ficam recusados (falha fechada): envio em partes (`eTag` "md5-N"), `eTag` ausente, divergência, forma não canônica e tipos errados.

Assim, `sha256`, largura e altura (que o banco não consegue verificar, porque não lê o arquivo) ficam presos ao conteúdo exato que o Storage guardou. A **prova de processamento** continua sendo a posse da credencial do gravador, exclusiva do servidor, que só grava depois de `processIdentityImage`.

**Verificado:**
- localmente, o `eTag` é igual ao MD5 dos bytes;
- no teste ponta a ponta, o `eTag` e o tamanho conferem com o objeto baixado, e o WebP baixado tem as dimensões registradas, sem EXIF.

**Pendente no remoto:** confirmar que o Storage hospedado também grava o MD5 em envio único. Se não gravar, o registro falha fechado e o desenho precisa ser revisto antes da produção.

### 14.5 Entregue

| Peça | Conteúdo |
| --- | --- |
| Migration `20261120000400_nfc_identity_upload_binding.sql` (aditiva) | Bucket com `file_size_limit` de 5 MiB e só `image/webp`. Corpo do registro substituído pelo **próprio** dono técnico (mesmo dono, ACL e `search_path`), com o vínculo md5/bytes × eTag/tamanho |
| `src/lib/nfc/identity-upload.ts` | Orquestração: pedido → vaga → autorização prévia → processamento → teto da mestre → gravação pelo gravador → registro → **compensação**. Resultados: `CONFIRMED`; `REJECTED` (pedido inválido, motivo do processamento, `OUTPUT_TOO_LARGE`); `ABORTED` (`FORBIDDEN`, `UNAVAILABLE`, `BUSY`, `CONFLICT`, com `compensated` quando houve gravação) |
| `src/lib/nfc/identity-upload-supabase.ts` | Gravador do servidor: credencial só em `NFC_IDENTITY_WRITER_EMAIL`/`PASSWORD`, sessão em memória renovada antes do vencimento, falha fechada e sem log. Autorização prévia e registro com o **JWT do usuário** |
| `src/app/(cliente)/app/nfc/menus/identity-actions.ts` | Server Action `uploadMenuIdentityImage`, não ligada ao editor. **Substituída no M2.0** pela rota de upload com teto próprio (15.1) |
| `next.config.ts` | `experimental.serverActions.bodySizeLimit = "6mb"`. É a única mudança global e vale para **todas** as Server Actions |
| Testes | Ver 14.7 |

**Compensação:**
- Se o registro falha depois da gravação (recusa, conflito ou rede), a mesma chamada apaga o objeto, que ainda é órfão do gravador.
- Se o registro foi confirmado e só a resposta se perdeu, a policy do M1.6 **recusa** a exclusão: o ativo e o objeto ficam íntegros e seguem a limpeza de não referenciados (M4).
- Se a exclusão compensatória falha, sobra um órfão, que vira candidato depois de 24 h.

### 14.6 Limite de requisição no Next.js (viabilidade)

- **Tamanho do corpo:**
  - viável e aplicado com `serverActions.bodySizeLimit` (6 MiB);
  - o `proxyClientMaxBodySize` padrão (10 MB) do `src/proxy.ts` já comporta esse valor;
  - o Next.js aplica o limite globalmente, sem limite por action.
- **Taxa por usuário** (pedidos por janela):
  - um contador em memória só funciona com **uma** instância Node, e reinicia a cada deploy ou reinício;
  - não protege com várias instâncias nem contra ataque distribuído;
  - no M1.7 ficou **só** a vaga de concorrência (proteção de memória), que é correta em qualquer topologia, mas por processo;
  - a limitação de taxa durável (no banco, no proxy da hospedagem ou num serviço externo) continua pendente antes da produção, como já registrado no `AGENTS.md`;
  - depende de saber se a Hostinger roda uma ou várias instâncias.

### 14.7 Testes e resultados (20/11/2026, local)

**Antes das alterações:** a mesma bateria do M1.6 (13.4), com tudo aprovado, exceto `test:dashboard`.

**Depois das alterações:**

| Suíte | Resultado |
| --- | --- |
| `npm run test:db` (18 arquivos) | **1458 PASS**. Novo `018` com 13 asserções (bucket, vínculo e menor privilégio preservado), escrito antes e vermelho sem a migration. Os fixtures de `017` passaram a declarar md5/bytes; `016` só confere a privacidade do bucket |
| `npm run test:rls:api` | **100 PASS** em 3 execuções: 8 do M1.6 (agora declarando md5/bytes) e 6 novos do M1.7. Fixtures removidas |
| `npm test` | **112 PASS**: 9 novos em `tests/nfc-identity-upload.test.mjs`, escritos antes do módulo |
| `npm run lint` / `npm run typecheck` | 0 avisos / 0 erros |
| `npm run test:dashboard` | Executado depois, com autorização: **183 PASS** (14.9) |

**Cobertura por área:**
- **Autorização:** outra empresa e usuário sem vínculo recusados antes do processamento, sem objeto. Registro recusado depois da gravação (revogação simulada) gera compensação.
- **Processamento:** EXIF de orientação aplicado e removido; foto 1024 e capa 2560 em WebP; truncado, PNG-bomba de 400 MP, SVG e 4097 px recusados; 4096 px de cor única aceito; teto de saída.
- **Storage:** só a mestre processada é gravada; dono = gravador; `eTag` e tamanho conferem com o objeto baixado; credencial de ambiente válida grava, e errada ou ausente fecha o upload sem objeto.
- **Registro:** vínculo md5/bytes (8 variações recusadas no pgTAP); autoria do usuário.
- **Limpeza compensatória:** apaga quando o registro falha; preserva quando o registro foi confirmado sem resposta; registra quando a própria exclusão falha.
- **Concorrência:** 1 upload por usuário e no máximo 2 simultâneos.

**Base local depois:** 3 empresas, 1 menu (demo preservado), 0 ativos, 0 objetos e 4 usuários (os 3 anteriores mais o gravador local). Última migration: `20261120000400`.

### 14.8 Riscos residuais

- `bodySizeLimit` de 6 MiB vale para todas as Server Actions: as demais aceitam corpos maiores do que antes (de 1 MB para 6 MiB), sempre com autenticação e validação próprias.
- A vaga de concorrência é por processo, sem limitação de taxa durável (14.6).
- O MD5 no `eTag` do Storage hospedado não foi comprovado (14.4).
- O `sharp` na Hostinger (glibc e memória) continua sem prova (9.1), e o pico medido aqui foi no Windows.
- HEIC e iPhone real continuam pendentes.
- O upload ainda não aparece na interface: a action existe, mas o editor não a chama.

### 14.9 Aprovações e regressão concluída (20/11/2026)

**Aprovado pelo usuário:**
- entrada mantida em **5 MiB e 4096 px por lado**, sem ampliação nesta etapa;
- **WebP 82, foto até 1024 px e capa até 2560 px** homologados **provisoriamente**, sujeitos à validação visual com imagens reais;
- **uma instância** de aplicação no início;
- limitação de taxa durável **planejada** para a produção (14.11), sem infraestrutura remota agora.

**Regressão pendente concluída:**
- a pré-visualização `next dev` desta sessão foi encerrada com autorização e reiniciada depois; nenhum processo de outra sessão foi tocado;
- `npm run test:dashboard`: **183 PASS, 0 FAIL, saída 0** (antes eram 169; a diferença são os cenários do M1.6 e do M1.7 no mesmo harness); fixtures removidas.

**Situação final do M1.7:** pgTAP 1458, `test:rls:api` 100, `npm test` 112, `test:dashboard` 183, lint e typecheck sem erros.

### 14.10 Risco do limite global de 6 MiB nas Server Actions (medido no `next dev` local)

| Pedido sem sessão | Resultado |
| --- | --- |
| ID de action **inexistente**, de 0,5 a 11 MiB, em `/`, `/login` e `/app/nfc/menus` | **409** em ~16 ms. O Next recusa **sem ler o corpo** |
| ID **real** e público (`login`) com até 5,99 MiB | Corpo lido e decodificado: erro de argumento, em ~30 ms, porque o teste não envia argumentos válidos |
| ID real com 6,5 MiB ou mais | **413** "Body exceeded 6mb limit" |
| ID real enviado em `/`, fora do `proxy` | Aceito: o ID de action vale em **qualquer** caminho |
| `uploadMenuIdentityImage` | **Inalcançável**: não aparece em nenhum manifesto enquanto nenhuma tela a importar |

**Conclusão:**
- O aumento **não** cria caminho de dados, contorno de autorização nem leitura de arquivos em outras actions.
- Todos os campos de texto das actions têm teto próprio antes do uso:
  - `maxEditorPayload` no editor;
  - 160 caracteres nos nomes;
  - 10 a 500 caracteres nos motivos;
  - 2048 caracteres nas URLs.
- Nenhuma outra action lê `File`.
- **O risco real é de recurso:** um cliente **sem sessão** pode fazer o servidor ler até 6 MiB por requisição (antes, 1 MB) usando o ID público de uma action, como a de `login`, em qualquer caminho.
  - Com uma instância e sem limitação de taxa, muitas requisições simultâneas aumentam memória e banda.
  - Nos caminhos com `proxy` (`/login`, `/app`, `/admin`), o próprio proxy já aceitava corpos de até 10 MB (`proxyClientMaxBodySize` padrão). O teto por requisição desses caminhos não subiu.
- **Decisão:** manter os 6 MiB no ambiente local, porque são necessários à entrada aprovada.
- **Mitigação antes da produção:**
  - limitar o corpo por caminho no servidor da hospedagem: 6 MiB só onde houver o upload de identidade e 1 MB nos demais;
  - limitar conexões e taxa (14.11).
- **Alternativa estrutural, se a hospedagem não permitir limite por caminho:** mover o upload para um Route Handler com limite próprio e verificação de `Origin`, e voltar o limite global para 1 MB.

### 14.11 Plano de limitação de taxa durável (produção; não implementado)

Começa com **uma instância**. Em camadas, da mais barata à mais robusta:

1. **Borda da hospedagem:**
   - limite de corpo por caminho (14.10);
   - limite de conexões e de requisições por IP no servidor web da Hostinger, se o plano permitir;
   - **não** depende de código.
2. **Aplicação, por processo** (já existe): vaga de 2 processamentos e 1 por usuário. Protege a memória do `sharp`.
3. **Banco** (durável, vale com várias instâncias e sobrevive a reinícios):
   - tabela privada de baldes por chave e janela;
   - uma função DEFINER `consume_rate_limit(escopo)`, chamada com o JWT do usuário (chave = `auth.uid()`) antes do processamento;
   - limites por escopo (`identity_upload` primeiro, `login` depois, por hash de IP de cabeçalho confiável);
   - exige migration, pgTAP, teste de concorrência e decisão de valores.

A camada 3 só é necessária se houver mais de uma instância ou abuso real. A camada 1 é pré-requisito da produção.

### 14.12 Próximo incremento local recomendado: M2.0, identidade no rascunho

A seção 9.3 exige que a mudança da **publicação** (foto obrigatória, snapshot e nova assinatura de `nfc_publish_menu`) entre **junto** com o editor. Se a publicação passasse a exigir foto antes de existir onde enviá-la, nenhum menu poderia ser publicado de novo.

Por isso, a ordem segura em passos pequenos é esta:

| Passo | Conteúdo | Publicação e compatibilidade |
| --- | --- | --- |
| **M2.0 (recomendado agora)** | Área de identidade no editor, **só no rascunho** e **só a identidade padrão**:<br>• enviar foto e capa pela `uploadMenuIdentityImage`;<br>• salvar com `nfc_save_menu_identity`, com enquadramento padrão (foco central, zoom 1);<br>• remover a capa;<br>• ver a mestre numa rota autenticada `private, no-store` que lê o Storage com o JWT do usuário (leitura de membro/ADMIN do M1.5);<br>• aviso de que a foto será exigida na próxima publicação, **sem bloquear** | **Nenhuma** mudança em `nfc_publish_menu`, no resolvedor ou na página pública. Publicações antigas e o fluxo atual intactos. Sem migration prevista: usa as funções do M1 e do M1.7 |
| M2.1 | Snapshot da identidade na publicação, foto obrigatória na **próxima** publicação, base de `identity_revision` (PT409), nova assinatura publicada **com** o editor | Publicações antigas sem foto continuam válidas e servidas |
| M2.2 | Substituições por unidade no editor, prévia por unidade e conflitos com `mergeIdentity` | Sem efeito público |
| M3 | Entrega pública e CSP (autorização própria) | Primeiro passo visível ao visitante |

**Testes do M2.0:**
- HTTP no `test:dashboard`: CLIENTE A envia e salva; B, sem vínculo e anônimo são recusados; arquivo inválido mostra o motivo sem gravar; revisão desatualizada gera conflito sem sobrescrever; a rota de imagem nega outra empresa e anônimo e responde `no-store`.
- O fluxo de publicação atual continua igual: regressão completa do editor.

**Fora do M2.0:** Pix, Wi-Fi, barra P3, resolvedor, entrega pública, unidades, enquadramento interativo (o teto de zoom de 4× ainda não foi homologado) e moderação.

## 15. Incremento M2.0 local: foto de perfil e capa no rascunho (20/11/2026)

**Sequência aprovada:** identidade primeiro no **rascunho** (M2.0), depois publicação (M2.1), substituições por unidade (M2.2) e, por fim, entrega pública (M3).

O M2.0 foi feito **só no ambiente local**, sem migration, reset, commit ou alteração remota. **Nada mudou** em publicação, resolvedor público, página pública, Pix, Wi-Fi ou barra P3. As publicações antigas e o histórico imutável continuam intactos.

### 15.1 Arquitetura do upload: rota própria e limite global de volta a 1 MB

A avaliação pedida resultou na adoção da rota própria:

- **Upload:** `POST /app/nfc/menus/[menuId]/identidade` (Route Handler, `src/app/(cliente)/app/nfc/menus/[menuId]/identidade/route.ts`), com teto de corpo **próprio** de 5 MiB + 64 KiB.
  - **Ordem:**
    1. **mesma origem** (Origin obrigatório e igual ao host, ou `x-forwarded-host`; `Sec-Fetch-Site` cruzado é recusado);
    2. **sessão**;
    3. só então a leitura do corpo, de modo que um cliente sem sessão nunca faz o servidor ler o arquivo;
    4. empresa atual e menu dela;
    5. revisão da identidade (desatualizada é recusada **antes** de processar ou gravar);
    6. processamento, gravador e registro (M1.7);
    7. `nfc_save_menu_identity`, com a nova imagem e enquadramento inicial, preservando a outra parte.
  - **Teto do corpo:** recusa pelo `Content-Length` declarado **sem ler** e, em fluxo sem tamanho declarado, interrompe a leitura assim que o teto é ultrapassado (`src/lib/nfc/identity-http.ts`).
- **Limite global das Server Actions:** **restaurado ao padrão de 1 MB** (`next.config.ts` sem `serverActions.bodySizeLimit`). A action de upload do M1.7 foi removida, porque a rota a substitui. O risco descrito em 14.10 **deixa de existir**: as actions públicas voltaram a ler no máximo 1 MB.
- **Credencial do gravador:** continua **só no servidor** (`getServerIdentityWriter`). O navegador nunca recebe a credencial nem fala com o Storage.
- **Proteção contra CSRF:** a verificação de origem da rota é equivalente à das Server Actions. Os cookies de sessão são `SameSite=Lax`.

### 15.2 Entregue

| Peça | Conteúdo |
| --- | --- |
| `src/lib/nfc/identity-http.ts` | `readLimitedMultipart` (teto sem ler / interrupção do fluxo / 415 / 400), `isSameOriginRequest` e `identityImageHeaders` (`private, no-store`, `nosniff`, `CORP same-origin`, CSP `default-src 'none'; sandbox`) |
| `src/lib/nfc/menu-identity-editor.ts` | Leitura e gravação com o JWT do usuário sobre as funções do M1; regras puras: `withImage` (troca reinicia o enquadramento **só** da parte), `withFraming`, `withoutCover` (só a capa) e `parseFramingFields`; `framingStyle` (prévia) e `framingZoomUiMax` |
| Rota de upload | 15.1 |
| `GET /app/nfc/menus/[menuId]/identidade/[assetId]` | Imagem para o editor: sessão, empresa atual, menu dela e **somente** ativos da identidade atual do rascunho. Lê o Storage com o JWT do usuário (leitura de membro/ADMIN do M1.5), **nunca** com o gravador. Resposta privada e sem cache. **Não** é entrega pública |
| `identity-actions.ts` (Server Actions pequenas) | `saveIdentityFramingAction`: só a parte informada, e só se a imagem ainda for a exibida (senão, conflito). `removeMenuCoverAction`: exige confirmação marcada. Base = revisão que a pessoa viu (PT409 em concorrência) |
| Editor (`identity-images.tsx`, `framing-controls.tsx`) | Seção "Foto de perfil e capa" (`#identidade`) acima do rascunho de textos e botões, com formulários comuns que funcionam sem JavaScript. Mostra o aviso **não bloqueante** "A foto de perfil será obrigatória na próxima publicação". A foto pode ser **trocada**, nunca removida ou ocultada; a capa é opcional, removível com confirmação. Enquadramento com foco horizontal e vertical e zoom, prévia ao vivo e valores sempre partindo do salvo |
| Harness (`test-dashboard-http.mjs`) | Gravador **próprio** da execução, com senha aleatória só no ambiente do servidor de teste; módulo `test-nfc-menu-identity-http.mjs` |

**Enquadramento:**
- foco de 0 a 1 e zoom ≥ 1, como no domínio e no banco;
- o controle de zoom vai até **4×**, teto **só da interface** (proposta 11.3, ainda não homologada). Um valor salvo maior estende o controle até ele e **nunca** é reduzido em silêncio;
- a solução definitiva do enquadramento (gesto, recorte por proporção do layout público) fica aberta, porque os mesmos campos `focusX`/`focusY`/`zoom` são usados por ela.

**"Ocultar" e "remover":**
- no padrão do menu, a capa só pode ser **removida** (sem capa no padrão);
- **ocultar** a capa é uma substituição por **unidade** (`HIDE`), distinta de "sem capa no padrão" (decisão de 19/11/2026), e fica para o M2.2.

### 15.3 Testes e resultados (20/11/2026, local)

| Suíte | Resultado |
| --- | --- |
| `npm test` | **117 PASS**: 5 novos em `tests/nfc-identity-editor.test.mjs`, escritos antes do código e vermelhos sem os módulos |
| `npm run test:dashboard` | **190 PASS**, saída 0, 7 cenários novos do M2.0 (15.4); fixtures removidas |
| `npm run test:db` | **1458 PASS**, sem migration nova |
| `npm run test:rls:api` | **100 PASS** em 3 execuções |
| `npm run lint` / `npm run typecheck` | 0 avisos / 0 erros |
| Conferência visual (pré-visualização local) | Usuário, empresa e menu **temporários** com imagens geradas, removidos ao final; a conta demo não foi usada. 15.4 |

### 15.4 Cenários verificados (servidor real `next start`)

- **Upload:**
  - a foto é processada (WebP de 1024 px), salva no rascunho com enquadramento inicial e o aviso de foto obrigatória some;
  - a capa sai com 2560 px;
  - `draft_revision` e `publication_revision` não mudam.
- **Imagem autenticada:**
  - a empresa atual recebe `image/webp` com `private, no-store` e `nosniff`;
  - **B**, um usuário com vínculo em A e B **atuando em B**, o anônimo e um ativo fora da identidade do rascunho recebem 404 ou login, sem imagem.
- **Enquadramento:**
  - salva só a parte e preserva a outra;
  - a tela parte do valor salvo;
  - zoom < 1 é recusado; imagem diferente da exibida resulta em conflito; as recusas não gravam.
- **Remoção:** a capa exige confirmação, a foto fica intacta e não existe remoção da foto.
- **Autorização e limites:** recusados **sem gravar objeto**:
  - B tentando enviar para o menu de A (404);
  - origem cruzada ou ausente (403);
  - anônimo (vai ao login);
  - 6 MB, JPEG truncado, SVG, 4097 px e revisão desatualizada.
- **Concorrência:**
  - dois envios simultâneos resultam em um salvo e um com conflito (ou "ocupado"), sem escrita perdida;
  - dois enquadramentos sobre a mesma base resultam em um salvo e um com conflito.
- **Limite das Server Actions:** um corpo de 2 MB numa Server Action é recusado (padrão de 1 MB restaurado).
- **Publicação:** um menu sem foto continua publicável, e a identidade não cria publicação.
- **Visual:**
  - em tela estreita e em desktop, a seção aparece em uma ou duas colunas;
  - a prévia ao vivo do zoom funciona pelo teclado, com foco visível e o aviso "Ajuste ainda não salvo.";
  - o enquadramento salvo continua após recarregar.

### 15.5 Riscos residuais

- **Validação visual com fotos reais:** a homologação de WebP 82, 1024 e 2560 é **provisória**; a conferência usou imagens geradas.
- **A prévia do enquadramento é aproximada:** usa `object-position` e `scale` a partir do foco. A geometria exata da página pública só será fixada no M3. Os valores salvos são os mesmos e não precisam de migração.
- **Ativo sem referência:** um conflito **depois** do upload (outra sessão salvou no intervalo) deixa um ativo registrado sem referência, que segue a limpeza de 15 dias (M4, ainda não implementada).
- **Proteção de recursos:** a rota lê até ~5 MiB de **usuários autenticados**; a proteção é a vaga por processo (2 e 1). A limitação de taxa durável segue o plano 14.11.
- **HEIC e iPhone real** continuam pendentes.

**Não iniciado:** M2.1, que exige a decisão de produto sobre a janela entre M2.1 e M3, em que a foto já é exigida para publicar mas ainda não aparece ao visitante.

## 16. Incremento M2.1 local: publicação da identidade com foto obrigatória (20/11/2026)

**Transição aprovada pelo usuário:** a foto de perfil é **obrigatória em novas publicações** mesmo antes de aparecer ao visitante (M3).

O M2.1 foi feito **só no ambiente local**, sem reset, commit ou alteração remota. **Não mudaram:**
- entrega pública e resolvedor;
- página `/p/{codigo}`;
- Pix, Wi-Fi e barra P3;
- substituições por unidade (M2.2 não iniciado).

### 16.1 Banco (migration `20261120000500_nfc_menu_identity_publication.sql`, aditiva)

- **Snapshot imutável em `nfc_menu_publications`:** `identity_revision`, `profile_asset_id` e o enquadramento, `cover_asset_id` e o enquadramento.
  - Publicações **antigas** ficam com as colunas **nulas** e continuam válidas e vigentes.
  - CHECK: ou nenhuma identidade (antiga), ou `identity_revision` com foto (nova). Enquadramento: foco de 0 a 1 e zoom ≥ 1, sempre completo.
  - FKs **compostas pela empresa** para `nfc_identity_assets`, com `ON DELETE RESTRICT`: um snapshot nunca referencia imagem de outra empresa, e uma imagem publicada não pode ser apagada.
  - A imutabilidade vem do gatilho existente (`deny_menu_publication_mutation`), que vale até para o proprietário. O dono dos menus só pode **inserir** as colunas novas.
  - O papel do resolvedor **não** recebeu leitura das colunas novas: a entrega pública fica igual até o M3.
- **`nfc_publish_menu(menu_id, base_draft_revision, base_publication_revision, base_scope_revision, base_identity_revision, idempotency_key)`:**
  - a assinatura anterior, sem identidade, foi **removida**, como previsto em 9.3;
  - **PT409** se a identidade mudou desde a revisão (como rascunho, publicação vigente e alcance);
  - **PT422** sem foto de perfil, ou com foto ou capa que não exista na empresa;
  - o snapshot é copiado da **mesma linha travada** (`FOR UPDATE`) na mesma transação serializável da publicação, junto com textos e botões, por isso é atômico;
  - a idempotência v3 inclui a base de identidade: a mesma chave com outra base resulta em 23505;
  - a resposta informa `identityRevision` do menu e da publicação vigente.
- **Marcação de referência:** um ativo referenciado por **qualquer** publicação, vigente ou histórica, continua referenciado e fica fora da limpeza de 15 dias (M4).

### 16.2 Aplicação

- **`publishMenu`** (`src/lib/nfc/menus.ts`):
  - exige `baseIdentityRevision`; base ausente, 0 ou fracionária não chega ao banco;
  - envia a base;
  - só considera a publicação confirmada se a identidade publicada for **exatamente** a revisada (menu e publicação vigente).
- **Revisão e publicação** (`/publicar`):
  - nova linha "Foto de perfil e capa", comparando hoje (com ou sem foto; as antigas aparecem como "Sem foto (publicada antes da exigência)") com o que será publicado, incluindo miniaturas pela rota autenticada do M2.0;
  - nota de que a foto ainda não aparece na página pública;
  - a falta de foto entra nos impedimentos (`identityImpediments`) e esconde a confirmação;
  - a confirmação carrega `base_identity_revision`, e o fluxo de resultado incerto (UNKNOWN) a preserva.
- **Editor:** o aviso passou a ser **bloqueante**: "A foto de perfil é obrigatória para publicar… a versão já publicada continua no ar".

### 16.3 Testes adaptados ao novo contrato (sem enfraquecer o que testavam)

- **pgTAP 011–014:** cada arquivo cria uma **fixture de teste**, desfeita pelo `rollback` do próprio arquivo, que dá a todo menu criado ali uma foto válida da própria empresa. Cada chamada de publicação recebeu a base de identidade (`1`). As assinaturas conferidas no catálogo passaram à nova.
- **pgTAP 015:** a publicação usa a `identity_revision` atual, e "publicações sem colunas de identidade (M1)" virou "com colunas desde o M2.1".
- **API e HTTP:** a fixture `scripts/test-identity-fixture.mjs` (`ensureMenuPhoto`) dá uma foto ao menu antes de publicar (só se não tiver) e devolve a base de identidade.
  - A chamada anônima direta passou a enviar o novo parâmetro, para continuar provando 42501 em vez de "função inexistente".
  - Cada módulo de identidade (M1.6, M1.7 e M2.0) passou a apagar só os **próprios** ativos; a limpeza final do harness apaga os ativos das empresas de teste depois de menus e publicações.
- **Equivalência do editor** (`test-nfc-menu-editor-api`): impedimentos do rascunho mais os da identidade equivalem ao veredito do banco, com um caso novo **sem foto**.

### 16.4 Resultados (20/11/2026, local)

| Suíte | Resultado |
| --- | --- |
| `npm run test:db` (19 arquivos) | **1503 PASS**. Novo `019` com **45** asserções, escrito antes e vermelho sem a migration |
| `npm run test:rls:api` | **100 PASS** em 3 execuções, com fixtures removidas |
| `npm run test:dashboard` | **190 PASS**, saída 0, executado **sem** `next dev` concorrente. Um cenário do M2.0 ("publicar sem foto") foi substituído pelo cenário ponta a ponta do M2.1 |
| `npm test` | **118 PASS** (novos: base de identidade em `publishMenu`; impedimento da foto) |
| `npm run lint` / `npm run typecheck` | 0 avisos / 0 erros |

**pgTAP 019:**
- catálogo: assinatura nova e antiga removida; corpo DEFINER e wrapper serializável; só `authenticated` executa; resolvedor sem leitura das colunas novas; dono sem UPDATE;
- **publicação antiga sem foto** preservada e vigente, inclusive após a recusa de uma nova publicação sem foto;
- sem foto → PT422; base de identidade atrasada ou adiantada → PT409; base 0 ou nula → 22023;
- snapshot com foto, capa e enquadramento exatos; replay; mesma chave com outra base → 23505;
- rascunho alterado depois: snapshot intacto; ativos da publicação continuam referenciados; snapshot imutável até para o proprietário; ativo publicado não pode ser apagado;
- FK composta recusa foto de **outra empresa**; CHECKs recusam snapshot sem foto e enquadramento inválido;
- isolamento: CLIENTE B não publica nem lê; membro de A lê; revogado não publica; ADMIN publica nova versão e o histórico fica com as duas.

**HTTP (servidor real):**
- sem foto: a API recusa e a tela mostra o impedimento sem oferecer confirmação;
- a revisão mostra a foto e a confirmação carrega a identidade apresentada;
- identidade alterada por outra sessão entre a revisão e a confirmação → "changed", sem publicar;
- **duas confirmações simultâneas** da mesma revisão → exatamente **uma** publicação;
- snapshot igual à identidade revisada e imutável depois de ajustar o rascunho;
- foto publicada continua referenciada.

**Base local depois:** 3 empresas, 1 menu (demo), 0 publicações, 0 ativos, 0 objetos e 4 usuários.

### 16.5 Transição até o M3

- **Publicações existentes (sem foto)** continuam vigentes e servidas como hoje; nada é migrado nem invalidado. A próxima publicação de cada menu exige foto.
- **Janela aprovada:** do M2.1 ao M3, a foto é exigida e guardada no snapshot, mas o visitante continua vendo a página atual (inicial do nome, sem imagens, CSP `img-src 'none'`). A tela de revisão avisa isso.
- **O M3** lerá a identidade **somente do snapshot da publicação vigente**, nunca do rascunho. Publicações antigas (colunas nulas) continuarão com a inicial. Será preciso:
  - conceder ao resolvedor leitura das colunas do snapshot;
  - escolher a entrega (9.2);
  - mudar a CSP para a origem escolhida.
- **Antes de aplicar no remoto** (autorização própria): verificar que não existe publicação remota com dados incompatíveis. As colunas novas são nulas, então as publicações existentes ficam como "antigas". Depois, criar o gravador e confirmar o MD5 no `eTag` (14.4).

### 16.6 Riscos residuais

- Substituições por unidade (M2.2) **não** entram no snapshot. Linhas criadas diretamente pela API do M1 em `nfc_menu_location_identities` não são publicadas até o M2.2; o M3 não deve lê-las do rascunho.
- A exigência da foto pode surpreender quem publicava com frequência. O editor e a revisão explicam isso, e as publicações vigentes continuam no ar.
- Testes antigos agora dependem de uma **fixture de foto**. Ela é explícita e documentada, e a regra em si é testada sem a fixture (019 e cenários HTTP).
- Pendências anteriores continuam: validação visual com fotos reais, HEIC e iPhone, limpeza de 15 dias (M4) e limitação de taxa durável.

## 17. Incremento M2.2 local: identidade visual por unidade (20–21/11/2026)

**Decisões aprovadas:**
- **Alternativa simples:** snapshot específico **somente** para unidades com substituição **efetiva** (foto própria, capa própria ou capa oculta). Unidades que herdam tudo, inclusive as associadas depois, usam a identidade padrão imutável **da mesma publicação**.
- **Contador agregado** `location_identity_revision`, preservando as revisões por unidade.
- **M5 e menor privilégio preservados.** O dono dos menus continua sem acesso a unidades, placas e configurações, e **não** foi criada função de leitura de alcance.

O M2.2 foi feito **só no ambiente local**, sem reset, commit ou alteração remota. **Não mudaram:**
- resolvedor e página pública;
- Pix, Wi-Fi e barra P3;
- associações de placas e unidades.

O M3 e o M4 não foram iniciados.

### 17.1 Arquitetura revisada antes de implementar

- **Já suportava:** o rascunho por unidade (M1), com tabela, função de salvar, leitura, revisão própria e FKs compostas com `RESTRICT`, e as regras puras (`resolveIdentity`).
- **Faltavam:**
  - snapshot por unidade;
  - confirmação do conjunto de substituições na publicação;
  - proteção das imagens usadas só por unidades em publicações;
  - suporte nas rotas e na interface.
- A mudança estrutural foi apresentada e aprovada antes de ser executada.

### 17.2 Banco (migration `20261120000600_nfc_menu_location_identity_publication.sql`, aditiva)

- **`nfc_menus.location_identity_revision`** (`NOT NULL`, padrão 0, nunca regride pelo `guard_menu`). Avança a cada salvamento de **qualquer** unidade. Salvar a identidade padrão **não** o altera, e salvar uma unidade **não** altera `identity_revision`: as edições continuam independentes.
- **`nfc_save_menu_location_identity`:** trava o **menu antes** da unidade (mesma ordem da publicação, sem ciclo de travas), mantém a revisão **própria** da unidade (PT409) e avança o agregado. Devolve `locationIdentityRevision`.
- **`nfc_menu_identity_status`:** passa a informar `locationIdentityRevision`.
- **`nfc_menu_publications`:** `location_identity_revision` e `location_override_count`.
  - Ambas nulas: publicações antigas e do M2.1, em que todas as unidades usam o padrão publicado.
  - Ambas preenchidas: com identidade.
- **`nfc_menu_publication_location_identities`** (nova, **imutável**): uma linha por unidade com substituição **efetiva**, contendo:
  - a revisão confirmada da unidade;
  - o modo de cada parte;
  - a imagem e o enquadramento **efetivos já resolvidos** contra o padrão da mesma revisão.
  
  Restrições:
  - **CHECKs:** linha só com substituição efetiva; foto efetiva sempre presente; capa oculta sem imagem; capa própria com imagem; capa herdada igual ao padrão (com ou sem capa).
  - **FKs compostas pela empresa**, todas `RESTRICT`: publicação, unidade e imagens.
  - **RLS:** leitura por membro ou ADMIN; o dono dos menus só **insere**; nenhuma escrita pela aplicação; o resolvedor ainda sem leitura (M3).
  - **Imutabilidade:** gatilho `deny_menu_publication_mutation`.
  - **Pacote completo:** a contagem de linhas é conferida no `check_menu_publication_bundle` (diferido).
- **`nfc_publish_menu(menu, rascunho, publicação, alcance, identidade, base_location_identity_revision, chave)`:**
  - a assinatura anterior foi **removida**;
  - PT409 se o agregado mudou desde a revisão;
  - idempotência v4;
  - na **mesma transação serializável**, com o menu travado, grava a identidade padrão e as linhas das unidades com substituição efetiva, resolvendo os elementos herdados com os valores do padrão **desta** revisão.
- **Marcação de referência:** imagens usadas por **qualquer** snapshot por unidade continuam referenciadas, e a FK `RESTRICT` impede apagá-las.
- **Limite das garantias:** um superusuário do banco consegue desligar gatilhos. A imutabilidade é garantida contra os papéis da aplicação e os donos técnicos (sem grants de UPDATE/DELETE), e a integridade referencial pelas FKs `RESTRICT`. Os gatilhos são uma camada adicional, não a única.

**Regra de leitura para o M3, somente do publicado:** placa → unidade da configuração. Se houver linha em `nfc_menu_publication_location_identities` para (publicação vigente, unidade), use-a. Senão, use a identidade padrão **da mesma publicação**. Placa sem unidade usa o padrão. É correto porque **toda** unidade com substituição efetiva no momento da publicação tem linha, e unidades associadas depois herdam o padrão publicado. Nunca ler o rascunho.

### 17.3 Aplicação

- **`src/lib/nfc/menu-identity-editor.ts`:**
  - leitura das substituições e do agregado;
  - `saveLocationIdentity`, com a revisão própria da unidade;
  - regras puras: `locationDraft`, `effectiveLocationIdentity` (via `resolveIdentity`), `withLocationImage`, `withLocationFraming`, `withLocationMode` (foto **nunca** oculta), `restoreInheritance`, `hasEffectiveOverride` e `inheritingLocations`.
- **Upload** (`POST .../identidade`): com `location_id`, a imagem processada vira a foto ou capa **própria da unidade**.
  - A unidade precisa ser da empresa atual (RLS do usuário e FK composta).
  - A revisão própria da unidade é conferida **antes** do processamento.
  - Valem o mesmo teto, a mesma origem, a mesma sessão e o mesmo gravador do M2.0.
- **Imagem autenticada:** passa a servir também as imagens próprias das unidades **do rascunho**.
- **`saveLocationIdentityAction`** (Server Action pequena):
  - grava modos e enquadramento da unidade, ou restaura a herança (`intent=restore`);
  - "Própria" exige a imagem que a unidade já tem, e trocá-la é pelo upload;
  - recusa ocultar a foto, revisão desatualizada, unidade de outra empresa e nenhuma alteração.
- **Editor**, seção "Identidade por unidade" (`#identidade-unidades`):
  - um painel por unidade (`<details>`, navegável pelo teclado);
  - resumo do estado ("Usa a foto e a capa padrão", "Foto própria · Capa oculta");
  - **prévia da identidade efetiva ao vivo, antes de salvar**;
  - opções de foto (do padrão ou própria) e de capa (do padrão, própria ou oculta);
  - enquadramento para imagens próprias;
  - aviso "Alterações ainda não salvas";
  - botão de restaurar a herança (só no rascunho);
  - envio de foto e capa próprias.
  
  Na identidade padrão, cada parte informa **quais unidades herdam** e serão afetadas por uma mudança.
- **Revisão e publicação:**
  - lista as unidades com identidade própria e mostra a identidade efetiva (miniatura, foto própria ou do padrão, capa própria, do padrão, oculta ou ausente);
  - informa que as demais unidades e as placas sem unidade usam o padrão;
  - a confirmação carrega `base_location_identity_revision`, e o fluxo de resultado incerto a preserva.
- **`publishMenu`:** exige `baseLocationIdentityRevision` e confirma que o agregado publicado é o revisado.

### 17.4 Testes e resultados (local)

| Suíte | Resultado |
| --- | --- |
| `npm run test:db` (20 arquivos) | **1559 PASS**. Novo `020` com **56** asserções, escrito antes e vermelho sem a migration. Testes 011–015 e 019 receberam a base do agregado; 015 passou a esperar `locationIdentityRevision` e a confirmar o agregado real |
| `npm run test:rls:api` | **102 PASS** em 3 execuções. Novo módulo `test-nfc-location-identity-api.mjs` |
| `npm run test:dashboard` | **197 PASS**, saída 0, sem `next dev` concorrente. Novo módulo `test-nfc-menu-location-identity-http.mjs` com 5 cenários |
| `npm test` | **119 PASS**. Novos: regras por unidade e agregado em `publishMenu` |
| `npm run lint` / `npm run typecheck` | 0 avisos / 0 erros |
| Conferência visual | Usuário, empresa, unidades e menu **temporários**, removidos ao final. Celular e desktop: estados herdado, próprio e oculto; prévia ao vivo; aviso de não salvo; estado salvo restaurado ao recarregar; sem erros no console |

**Cobertura exigida:**
- **Herança da identidade padrão:** pgTAP, HTTP e unitários.
- **Substituição de foto e capa:** upload por unidade, HTTP, pgTAP.
- **Ocultação da capa:** sim; ocultar a **foto** é sempre recusado.
- **Restauração da herança:** só no rascunho; a publicação anterior fica intacta e a próxima publicação sai sem a unidade.
- **Enquadramento e zoom:** por unidade e por parte.
- **Publicação de várias unidades:** 3 no rascunho (própria, oculta, herda) resultam em 2 linhas publicadas.
- **Snapshots imutáveis:** UPDATE e DELETE são recusados, inclusive pelo proprietário com os gatilhos ativos.
- **Concorrência:**
  - unidades diferentes são salvas ao mesmo tempo sem conflito;
  - a mesma unidade gera um salvamento e um conflito;
  - unidade alterada entre a revisão e a confirmação resulta em "changed";
  - agregado atrasado ou adiantado resulta em PT409.
- **Isolamento:**
  - unidade ou imagem de outra empresa recusada (ação, upload e FK);
  - B, usuário sem vínculo e anônimo não leem nem alteram;
  - nenhuma escrita direta pela API.
- **Proteção de imagens:** foto usada **só** pelo snapshot de uma unidade continua referenciada e não pode ser apagada; unidade presente em snapshot não pode ser apagada.
- **Compatibilidade:** publicações antigas e do M2.1 válidas (colunas nulas), lidas pela regra de fallback.
- **Regressão:** completa.

**Base local depois:** 3 empresas, 2 unidades (demo, preexistentes), 1 menu (demo), sem publicações, substituições, ativos nem objetos. 4 usuários.

### 17.5 Riscos residuais e pendências

- **Imagem própria ao voltar ao padrão:** ao trocar uma parte própria por "do padrão" ou "oculta", a imagem própria sai do rascunho da unidade. Para usá-la de novo é preciso enviá-la outra vez. O ativo fica registrado até a limpeza de 15 dias (M4, pendente).
- **Ativos sem referência:** um conflito **depois** do upload de unidade (outra sessão alterou a unidade no intervalo) deixa um ativo registrado sem referência, que também depende do M4.
- **Exclusão de unidade:** unidade com substituição ou presente em snapshot não pode ser excluída (`RESTRICT`). O arquivamento de unidades continua como decisão futura (9.5).
- **Pendências anteriores:** limitação de taxa durável, validação visual com fotos reais, HEIC e iPhone, MD5 no `eTag` do Storage hospedado e prova do `sharp` na Hostinger.

### 17.6 Preparação para o M3 (não iniciado)

1. Conceder ao papel do resolvedor leitura **somente** das colunas de identidade da publicação vigente e das linhas por unidade dessa publicação, com policy pela publicação vigente, como já existe para as publicações.
2. Em `resolve_plate`: obter a unidade da configuração vigente e aplicar a regra de leitura de 17.2, **somente sobre o publicado**. Publicações sem identidade (antigas) continuam com a inicial do nome.
3. Escolher a entrega das imagens (9.2): URL assinada de curta duração ou proxy pelo servidor. O bucket continua privado.
4. Ajustar a CSP `img-src` só para a origem escolhida e validar o enquadramento visual com a geometria real da página pública.
5. Testes: resolvedor por unidade (com linha, sem linha, placa sem unidade, publicação antiga), isolamento e cache.

## 18. M3: exibição pública da identidade visual (decisões aprovadas em 21/11/2026)

### 18.1 Decisões aprovadas

1. **Entrega das imagens pelo próprio servidor:**
   - o Storage continua privado;
   - cada imagem é autorizada pela **publicação vigente** de uma placa ativa e desbloqueada;
   - nada de URLs assinadas entregues ao visitante.
2. **Cache:** `private, no-cache, must-revalidate`, sem cache compartilhado.
   - ETag pela versão da imagem; HEAD com os mesmos cabeçalhos;
   - a resposta 304 só sai **depois** da mesma verificação de autorização do 200;
   - `max-age=3600` foi rejeitado por conflitar com a revogação imediata.
3. **Identidade técnica leitora:**
   - usuário do Supabase Auth exclusivo, **separado do gravador**, sem vínculo nem papel global, credencial só no servidor e criado localmente por script;
   - lê **somente** objetos referenciados por uma publicação vigente (identidade padrão ou linha de unidade);
   - nada de `service_role` nem acesso a objetos arbitrários.
4. **Fontes:** Sora nos títulos e Plus Jakarta Sans nos textos, **auto-hospedadas** (`font-src 'self'`), com fallback do sistema e sem Google Fonts.
5. **Layout:** a Variante B (v4c) no menu público, com cabeçalho cinematográfico, foto circular, botões e rodapé, só com CSS e sem JavaScript. Pix, Wi-Fi e a barra P3 ficam **fora** (08F), mas o layout preserva o espaço da base e as áreas seguras para eles.

**Requisitos adicionais:**
- o resolvedor usa **exclusivamente** a identidade da publicação vigente, nunca o rascunho;
- herança e substituições por unidade do M2.2 preservadas;
- publicações antigas sem imagens continuam funcionando, com a inicial e a faixa tonal;
- placa bloqueada ou inativa não entrega imagem;
- nada de IDs internos, caminhos do Storage ou credenciais na resposta;
- CSP restritiva, sem `unsafe-inline`;
- a prévia autenticada representa o rascunho;
- medir o impacto das consultas **antes** de mudar conexões ou timeouts;
- validar cache, revogação, republicação e concorrência;
- a leitora nunca consulta objetos fora do escopo.

### 18.2 Arquitetura

- **Identidade efetiva, só do publicado.** Configuração vigente da placa → `location_id`. Se houver linha em `nfc_menu_publication_location_identities` para (publicação vigente, unidade), vale a linha. Senão, vale a identidade padrão **da mesma publicação**. Placa sem unidade usa o padrão; publicação sem identidade (antiga) fica sem imagens.
- **Projeção pública:** `resolve_plate` devolve o modo, o enquadramento e uma **versão** de cada imagem (prefixo do `sha256` do conteúdo), sem IDs, caminhos ou empresa.
- **Função de imagem:** `resolve_plate_identity_image(codigo, parte, versao)` devolve **ao servidor** o caminho e o formato, só quando a versão é a da imagem efetiva da publicação vigente de uma placa ativa e desbloqueada com menu disponível. As duas funções usam a **mesma** resolução interna, para nunca divergirem.
- **Leitura no Storage:** pela identidade leitora, com uma policy que exige o objeto referenciado por publicação **vigente**. A rota pública (M3.1) responde `/p/{codigo}/imagem/{parte}-{versao}.webp`.
- **Página (M3.2):** cabeçalho v4c com estilo gerado por resposta (enquadramento por imagem) e o hash desse estilo na CSP da própria resposta; `img-src 'self'` e `font-src 'self'`.

### 18.3 Sequência

| Passo | Conteúdo | Situação |
| --- | --- | --- |
| **M3.0** | Banco: resolução interna, `resolve_plate` com identidade, função de imagem, permissões mínimas do dono do resolvedor, identidade leitora, policy do bucket e preparação local; parser TypeScript compatível (a página ainda ignora a identidade) | Concluído localmente em 21/11/2026 (seção 19) |
| M3.1 | Rota de imagem pela leitora, `no-cache` + ETag + 304 após a autorização, HEAD | Concluído localmente em 21/11/2026 (seção 20) |
| M3.2 | Página Variante B, fontes auto-hospedadas, CSP com hash por resposta, prévia autenticada com o rascunho | Não iniciado |
| M3.3 | Medição de desempenho e checklist em aparelhos reais | Não iniciado |

## 19. Incremento M3.0 local: banco, resolvedor e permissões mínimas (21/11/2026)

Feito **só no ambiente local**, sem reset, commit ou alteração remota.

**Fora do M3.0:**
- rota de imagem (M3.1);
- página Variante B, fontes e CSP (M3.2);
- validação em aparelhos (M3.3).

A página pública continua com o layout do 08C. O parser passou a validar a identidade, mas o renderizador ainda a ignora.

### 19.1 Banco (migration `20261120000700_nfc_public_identity_resolver.sql`, aditiva)

- **`nfc_private.resolve_plate_effective(code)`**, resolução interna **única**, do dono `nfc_resolver_owner` e **não** executável pelo executor:
  - mantém exatamente as verificações do 08C: código canônico, placa ACTIVE e sem bloqueio, configuração vigente, publicação vigente da mesma empresa e botões utilizáveis;
  - acrescenta a **identidade efetiva somente do publicado**: a linha de `nfc_menu_publication_location_identities` para (publicação vigente, unidade da configuração) se existir, ou a identidade padrão **da mesma publicação**;
  - publicação sem identidade (antiga) devolve `identity: null`;
  - o bloco privado `_assets` (empresa e IDs dos ativos) nunca sai do banco.
- **`nfc_private.resolve_plate(code)`**: passa a ser a projeção pública da resolução interna, sem `_assets`. O menu ganha `identity: { profile: { version, framing }, cover: { version, framing } | null } | null`, em que `version` são os 16 primeiros hex do `sha256` do conteúdo. Sem IDs, unidade, empresa ou caminhos.
- **`nfc_private.resolve_plate_identity_image(code, part, version)`**:
  - executável pelo executor;
  - devolve **ao servidor** `{object, format, sha256}` só quando a versão pedida é a da imagem efetiva **agora**, da publicação vigente de uma placa ativa e desbloqueada com menu disponível;
  - qualquer outro caso devolve `null`, inclusive rascunho, outra unidade, capa oculta, publicação antiga, placa preparada, inativa ou bloqueada, versão antiga, parte desconhecida e código malformado.
- **Permissões concedidas ao `nfc_resolver_owner`**, somente leitura:

  | Objeto | Colunas ou linhas |
  | --- | --- |
  | `nfc_plate_configurations` | `location_id` |
  | `nfc_menu_publications` | colunas de identidade (revisão, ativos e enquadramentos) |
  | `nfc_menu_publication_location_identities` | colunas do snapshot, com policy limitada às linhas da **publicação vigente** |
  | `nfc_identity_assets` | `id`, `organization_id`, `content_sha256`, `format`, `master_object`, com policy limitada a ativos referenciados por **publicação vigente** |

  **Não recebe:** colunas de identidade do rascunho em `nfc_menus`, `nfc_menu_location_identities`, autoria, largura nem a marca de limpeza.
- **Executor:** continua sem tabelas. Executa só `resolve_plate` e `resolve_plate_identity_image`; a resolução interna dá 42501.
- **Identidade leitora:**
  - `nfc_private.identity_storage_readers`, sem acesso pela aplicação;
  - **travas (23514):** a leitora não recebe vínculo nem papel global, um usuário vinculado não vira leitora, e gravador e leitora nunca são a mesma pessoa, nos dois sentidos;
  - **helpers DEFINER** do dono do Storage: `is_identity_storage_reader()` e `identity_object_currently_published(name)`;
  - **uma única policy:** `nfc_identity_masters_select_reader_published` (SELECT), para objetos referenciados por publicação **vigente**, padrão ou linha de unidade. Sem INSERT, UPDATE nem DELETE;
  - o dono do Storage recebeu leitura mínima para essa decisão: ponteiro da publicação vigente e IDs dos ativos das publicações e das linhas por unidade.
- **Preparação local:** `npm run db:reader:local` (`scripts/setup-local-identity-reader.mjs`), idempotente, com credencial só em `.env.local` (`NFC_IDENTITY_READER_EMAIL`/`PASSWORD`) e sem `service_role`.

### 19.2 Aplicação (compatibilidade, sem mudança visual)

- `src/lib/nfc/public-resolver.ts`:
  - `PublicMenu.identity` é validado com o mesmo contrato do banco: chaves exatas, versão `^[0-9a-f]{16}$`, foco de 0 a 1 e zoom ≥ 1;
  - qualquer desvio, inclusive caminho ou ID, vira 503 neutro.
- `previewMenu` (prévia do rascunho): `identity: null` até o M3.2.

### 19.3 Testes e resultados

| Suíte | Resultado |
| --- | --- |
| `npm run test:db` (21 arquivos) | **1629 PASS**. Novo `021` com **70** asserções, escrito antes e vermelho sem a migration. Ajustes com justificativa M3.0: 010 (executor ganha a função de imagem; o dono lê `location_id`), 013 (menu público com `identity`), 016 e 017 (nova policy da leitora), 019 (o resolvedor lê a identidade **publicada**) |
| `npm run test:rls:api` | **104 PASS** em 3 execuções. Novo `test-nfc-identity-reader-api.mjs` com imagens **reais** (processadas, gravadas e registradas), API real do Storage e conexão real do executor |
| `npm run test:dashboard` | **199 PASS**, saída 0, sem `next dev` concorrente (a página pública continua igual) |
| `npm test` | **120 PASS**, com o contrato da identidade pública |
| `npm run lint` / `npm run typecheck` | 0 / 0 |

**Segurança verificada** (API real e pgTAP):
- **A leitora baixa** a foto e a capa padrão e a foto da unidade **publicadas**.
- **A leitora não baixa:**
  - imagem só do rascunho;
  - órfão;
  - imagem de publicação anterior (revogação **imediata** na republicação).
- **A leitora não consegue:** listar o rascunho ou órfãos, gravar, apagar, mover, ler tabelas nem receber vínculo.
- **B** não baixa imagens de A.
- **O executor** recebe a identidade efetiva por unidade e o padrão só do publicado, **nunca** a imagem do rascunho, e não lê `storage.objects`, ativos nem a resolução interna.

### 19.4 Impacto medido (antes de mexer em conexões ou timeouts)

Banco local, como `nfc_resolver_executor`, 3 rodadas × 2000 chamadas, placa MENU com unidade e sem unidade:

| Função | Antes (08C) | Depois (M3.0) |
| --- | --- | --- |
| `resolve_plate` | ~0,27 ms | ~0,60–0,69 ms |
| `resolve_plate_identity_image` | — | ~0,77–0,92 ms |

- Uma visita com foto e capa somará cerca de 2,3 ms de banco em 3 consultas (antes, 1 consulta de 0,27 ms).
- O timeout do executor é 1 s e o limite é de 5 conexões. **Nenhum limite foi alterado.**
- O efeito sob concorrência (3 consultas por visita disputando 5 conexões) deve ser medido no M3.1/M3.3, antes de qualquer ajuste.

### 19.5 Riscos residuais

- **Credencial da leitora vazada:** permite ler imagens **já publicadas**, de qualquer empresa, por caminho, e os caminhos contêm UUIDs impossíveis de adivinhar. Não permite ler rascunhos, órfãos ou imagens retiradas da publicação vigente. Mitigação: credencial só no servidor e rotação.
- **"Publicada" não exige placa ativa:** a leitora lê o que está na publicação vigente mesmo sem placa ativa. Essa é a decisão "publicação vigente". A rota do M3.1 acrescenta a exigência de placa ativa e desbloqueada pela função de imagem.
- **Mais consultas por visita:** pendente a medição sob concorrência; a limitação de taxa durável continua pendente antes da produção.
- **Gatilhos:** como antes, as travas por gatilho não protegem contra superusuário. A proteção vem das permissões e das FKs.

### 19.6 Próximo incremento proposto: M3.1, entrega das imagens

- **Rota pública** `GET|HEAD /p/{codigo}/imagem/{perfil|capa}-{versao}.webp`:
  - sem sessão nem cookies, fora do proxy;
  - chama `resolve_plate_identity_image` (autorização a **cada** requisição);
  - baixa a mestre pela identidade leitora (sessão em memória e falha fechada, como o gravador).
- **Cache:** `private, no-cache, must-revalidate` e `ETag` = versão.
  - `If-None-Match` igual responde **304 só depois** da autorização;
  - versão não vigente, placa bloqueada ou inativa e republicação dão 404 neutro;
  - HEAD com os mesmos cabeçalhos.
- **Cabeçalhos:** `nosniff`, CORP `same-origin`, CSP `default-src 'none'; sandbox`, `X-Robots-Tag` noindex e `Referrer-Policy` no-referrer.
- **Testes HTTP:** 200, 304 com e sem autorização (304 nunca para placa bloqueada), HEAD, revogação imediata, republicação, concorrência e medição com várias visitas simultâneas.
- **A página ainda não referencia as imagens:** isso é o M3.2.

## 20. Incremento M3.1 local: entrega pública segura das imagens (21/11/2026)

Feito **só no ambiente local**, sem migration, reset, commit ou alteração remota. **A página pública visual não mudou**: continua sem `<img>` e com `img-src 'none'` até o M3.2. Pix, Wi-Fi, barra P3 e os demais módulos não foram tocados.

### 20.1 Entregue

- **Rota `GET|HEAD /p/{codigo}/imagem/{perfil|capa}-{versao}.webp`** (`src/app/p/[code]/imagem/[file]/route.ts`):
  - sem sessão, sem cookies e fora do proxy;
  - query string ignorada.
- **`src/lib/nfc/public-identity-image.ts`**, núcleo puro e testável:
  - nome do arquivo estrito (`perfil|capa`, 16 hex, `.webp`); código ou nome malformado devolve 404 **sem consultar o banco**;
  - **autorização a cada pedido** por `resolve_plate_identity_image`: publicação vigente, placa ativa e desbloqueada, imagem efetiva da unidade ou do padrão;
  - a resposta do banco é validada de novo: caminho no padrão, WebP, `sha256` coerente com a versão;
  - **304 só depois da autorização**, por `If-None-Match` (forte, fraco, lista ou `*`), sem tocar no Storage;
  - leitura do bucket privado pela **identidade leitora**;
  - **integridade:** os bytes precisam ter exatamente o `sha256` registrado;
  - **revogação entre a autorização e a leitura:** se a leitura falha, a autorização é **refeita**. Revogada vira 404; ainda autorizada é falha real do Storage e vira 503.
- **Respostas:**

  | Caso | Status e cabeçalhos |
  | --- | --- |
  | Sucesso | 200: `image/webp`, `Cache-Control: private, no-cache, must-revalidate`, `ETag: "<versão>"` |
  | Conteúdo não mudou | 304: mesmo `Cache-Control` e `ETag` |
  | Não autorizado, revogado, inexistente ou malformado | 404 neutro, sem corpo, `no-store` |
  | Banco ou Storage indisponível, ou conteúdo divergente | 503 neutro, sem corpo, `no-store` |

  Todas as respostas trazem `nosniff`, CORP `same-origin`, `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer` e CSP `default-src 'none'; sandbox`, e nunca cookies, caminhos, IDs ou credenciais.
- **`src/lib/nfc/public-identity-image-server.ts`:**
  - pool **único** do executor (o mesmo da página, com os limites H6 inalterados);
  - leitora com sessão em memória renovada antes do vencimento e falha fechada;
  - sem `service_role`, sem log.
- **Sem cache em memória das imagens**, como decidido; a revisão disso fica para depois das medições.

**Observação:** o Next.js remove o `Content-Length` de respostas HEAD sem corpo. Status, ETag, cache e cabeçalhos de segurança do HEAD são os mesmos do GET, e HEAD passa pelas **mesmas** verificações, inclusive a leitura e a integridade do objeto.

### 20.2 Testes e resultados (21/11/2026, local)

| Suíte | Resultado |
| --- | --- |
| `npm test` | **129 PASS**. Novo `tests/nfc-public-identity-image.test.mjs` com 9 testes, escritos antes do módulo, incluindo a corrida de revogação |
| `npm run test:dashboard` | **204 PASS**, saída 0, sem `next dev` concorrente. Novo `scripts/test-public-identity-image-http.mjs` com 5 cenários e uma leitora **própria** da execução no ambiente do servidor de teste |
| `npm run test:rls:api` | **104 PASS** em 3 execuções |
| `npm run test:db` | **1629 PASS** (sem migration nova) |
| `npm run lint` / `npm run typecheck` | 0 / 0 |

**Cenários HTTP (servidor real, imagens reais processadas, gravadas e registradas):**
- **200:** bytes com o `sha256` registrado e WebP válido; cabeçalhos completos; nenhum ID ou caminho.
- **HEAD:** igual ao GET, sem corpo.
- **304:** por ETag no GET e no HEAD.
- **Identidade efetiva:**
  - a unidade com substituição entrega a própria foto; a capa oculta e a foto padrão dão 404;
  - a placa sem unidade entrega a foto e a capa padrão;
  - empresa A × B são isoladas;
  - formatos inválidos, códigos inexistentes ou malformados dão 404.
- **Revogação imediata, inclusive com ETag (nunca 304 sem autorização):**
  - rascunho alterado não muda o público;
  - **republicação** revoga a versão anterior;
  - **bloqueio** e **desativação** da placa dão 404.
- **Falha do Storage** (leitora sem permissão):
  - 503 neutro sem corpo;
  - o 304 continua respondendo depois da autorização;
  - a recuperação é automática.
- **Concorrência:**
  - 30 pedidos simultâneos dão 200 com bytes corretos;
  - 20 pedidos durante uma **republicação** dão só 200 com a imagem pedida ou 404, **nunca bytes de outra versão**. A primeira execução expôs 503 nessa corrida, o que levou à reautorização descrita acima.

### 20.3 Medições

**Servidor de produção local limpo** (`next start`, leitora local, imagem real, 20 a 60 amostras):

| Etapa | p50 | p95 |
| --- | --- | --- |
| Autorização no banco (pool do executor) | 2,2 ms | 10 ms |
| Leitura do Storage pela leitora (~2 KB) | 7 ms | 8,3 ms |
| **HTTP 200 (total)** | **13 ms** | **22 ms** |
| **HTTP 304** | **4,6 ms** | **5,3 ms** |

Trinta autorizações simultâneas levaram cerca de 50 ms no total, com o limite de 5 conexões do executor.

**Dentro do harness de testes** (`next start` de teste, junto com os demais módulos):

| Medida | p50 | p95 |
| --- | --- | --- |
| Imagem 200 | 12,2 ms | 15,7 ms |
| Página `/p` | 4,8 ms | 5,6 ms |
| 30 simultâneas (181 ms no total) | 158 ms | 179 ms |

- **304 a cerca de 200 ms no harness:** inclusive com `node:http`. Esse tempo **não se reproduz** num servidor isolado (4,6 ms), nem com um 304 mínimo do Next.js (2,6 ms em produção e 10 ms em dev). A causa no ambiente do harness **não foi identificada** e fica para o M3.3, com medição sob carga.
- **Limite de conexões:** o `CONNECTION LIMIT 5` do executor vale para **todos os processos**. Durante a medição, um pool externo com conexões ociosas fez o servidor responder 503 neutro (falha fechada correta).
  - Em produção, várias instâncias ou ferramentas conectadas como executor disputam as mesmas 5 conexões.
  - Pooler em modo transação (já previsto em `docs/supabase.md`) e dimensionamento devem ser decididos no M3.3, com medição. **Nenhum limite foi alterado.**

### 20.4 Riscos residuais

- **Limitação de taxa:** a rota pública faz 1 consulta e 1 leitura do Storage por imagem, e um 304 faz 1 consulta. Sem limitação de taxa durável, um volume alto de pedidos consome conexões do executor (máximo 5) e tráfego de saída do Storage. A limitação na borda da hospedagem e no banco (14.11) continua pré-requisito da produção.
- **Imagens originais em tamanho cheio:** a capa original tem até 2560 px. Variantes menores dependem de medição em aparelhos reais (M3.3).
- **Leitora:** continua lendo objetos de publicação vigente mesmo sem placa ativa (19.5). A rota acrescenta a exigência de placa ativa e desbloqueada.
- **Cache do navegador:** com `no-cache`, cada exibição revalida (304 barato). Não há cache compartilhado.
- **Pendências anteriores:** HEIC e iPhone, `sharp` na Hostinger e MD5 no Storage hospedado.

### 20.5 Preparação para o M3.2 (página Variante B)

1. **`renderMenuPage`** recebe `identity` e monta as URLs `/p/{codigo}/imagem/{perfil|capa}-{versao}.webp`. O código da placa precisa ser passado ao renderizador, sem IDs internos.
2. **Cabeçalho v4c** só com CSS:
   - capa cinematográfica com a transição de desfoque e esmaecimento (`backdrop-filter`, com fallback);
   - foto circular de 96/88/120 px com anel;
   - fallbacks: capa ausente ou oculta usa a faixa tonal, e publicação antiga usa a inicial.
3. **Enquadramento:** `object-position` e `transform` por imagem num bloco `<style>` **gerado por resposta**, com o `sha256` desse bloco na CSP da própria resposta. Sem `unsafe-inline` e sem `style=""`.
4. **CSP:** `img-src 'self'`; `font-src 'self'` com **Sora** e **Plus Jakarta Sans** auto-hospedadas (woff2 em `public/`, com licença registrada) e fallback do sistema.
5. **Botões e rodapé** no estilo v4c, com os três tipos atuais. O espaço da base e as áreas seguras ficam preparados para Pix, Wi-Fi e a barra P3 (08F), sem implementá-los.
6. **Prévia autenticada (`/previa`):** a identidade do **rascunho**, com as imagens pela rota autenticada do M2.0. Ela não deve usar a rota pública, que só serve o publicado.
7. **Testes:** HTML com e sem identidade, por unidade, publicação antiga; hash do estilo igual ao da CSP; nenhuma origem externa; capturas em 320, 375, 390 e 1440 px, claro e escuro, comparadas com a v4c.

## 21. Incremento M3.2 local: página pública Variante B v4c (21/11/2026)

Feito **só no ambiente local**, sem migration, sem mudança de permissões ou políticas, sem reset, commit ou alteração remota. Resolvedor, rota de imagens do M3.1, publicação e snapshots **não mudaram**. Pix, Wi-Fi, barra P3 e o M3.3/M4 **não foram iniciados**.

### 21.1 Entregue

- **`renderMenuPage(conteudo) → { html, csp }`** (`src/lib/nfc/public-resolver-response.ts`), portado do mockup aprovado `menu-v4c.html` (variante B), somente HTML e CSS, sem JavaScript:
  - **cabeçalho cinematográfico:** capa que sangra até as bordas no celular (`clamp(10rem, min(54vw, 30svh), 15rem)`), desfoque progressivo da base (`backdrop-filter` mascarado; 10 px no claro, 6 px no escuro) e esmaecimento até a cor da página; no desktop (≥ 1024 px), "tela de cinema" de até 80rem, altura `clamp(18rem, 22vw, 22rem)`, cantos de 32 px e sombra longa;
  - **foto circular** de 96 px (88 px abaixo de 360 px, 120 px no desktop), metade sobre a capa, com anel na cor da página, contorno fino e sombra;
  - nome (`h1`) e descrição centralizados; pílulas de 60 px com ícone em círculo e seta; rodapé com a marca e "Powered by ADSCOM";
  - temas claro e escuro fixados pela publicação; `prefers-reduced-motion` respeitado; áreas seguras (`viewport-fit=cover`, `env(safe-area-inset-*)`) já na base, preparadas para a barra futura.
- **Identidade somente da publicação vigente:** `publicMenuPage(codigo, menu)` monta `/p/{codigo}/imagem/{perfil|capa}-{versao}.webp` a partir das versões devolvidas por `resolve_plate` (identidade efetiva da unidade ou do padrão). A página nunca lê o rascunho. O código só aparece nas URLs das imagens da própria placa; páginas de erro continuam sem ele.
- **Fallbacks:** publicação antiga sem identidade → **inicial do estabelecimento** e faixa tonal; capa ausente ou oculta → **faixa tonal** (`clamp(5.5rem, 24vw, 7rem)`; 7rem sem sombra no desktop) com a foto sobreposta.
- **Defesa no renderizador:** só são aceitas URLs de imagem das duas rotas aprovadas (pública da placa, com código canônico e parte coerente, ou autenticada do rascunho). Qualquer outro valor é descartado e vira fallback. Enquadramento fora do contrato vira o padrão (centro, sem zoom).
- **Enquadramento:** `object-fit: cover`, `object-position` e `transform: scale()` a partir do ponto focal (mesma regra da prévia do editor), num **segundo bloco `<style>` gerado por resposta** contendo somente números formatados. O CSS fixo tem hash constante.
- **CSP por resposta:** `default-src 'none'; style-src 'sha256-<fixo>' ['sha256-<enquadramento>']; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`. Sem `unsafe-inline`, sem `style=""`, sem scripts e sem origem externa.
- **Fontes auto-hospedadas** em `public/fonts/menu/`: Sora e Plus Jakarta Sans variáveis, subconjuntos latin e latin-ext (cerca de 86 KB), `font-display: swap`, fallback `"Segoe UI", system-ui, -apple-system, Roboto, sans-serif`. São os mesmos arquivos WOFF2 do Google Fonts que o `next/font` já baixava no build, copiados sem modificação; licença OFL 1.1 e avisos de copyright (conferidos na tabela `name`) em `public/fonts/menu/OFL.txt`.
- **Prévia autenticada (`/previa`):** lê a identidade **padrão do rascunho** com o JWT do usuário (`readMenuIdentity`) e usa **somente** a rota autenticada `/app/nfc/menus/{menu}/identidade/{ativo}` (`draftImagePath`). Rascunho sem foto mostra a inicial. Falha ao ler a identidade dá 503 neutro. CSP igual à pública, com `frame-ancestors 'self'`.
- `buildResolverResponse(decisao, metodo, codigo)` passa a receber o código (rota `/p/[code]`).

### 21.2 Testes e resultados (21/11/2026, local)

| Suíte | Resultado |
| --- | --- |
| `npm test` | **134 PASS**. Testes da página reescritos antes da implementação (falharam por ausência das exportações): sem identidade, com foto e capa, capa ausente/oculta e tema escuro, botões/rodapé/fontes, URLs fora das rotas aprovadas e enquadramento inválido, resposta HTTP com CSP da própria página; prévia com a identidade do rascunho |
| `npm run test:dashboard` | **206 PASS**, saída 0, sem `next dev` concorrente (2 cenários novos: página M3.2 e prévia M3.2) |
| `npm run test:rls:api` / `npm run test:db` | **104 PASS** / **1629 PASS** (sem migration nova) |
| `npm run lint` / `npm run typecheck` | 0 / 0 |

**Cenários HTTP novos (servidor real, imagens reais):**
- página pública com a CSP exata dos estilos servidos; unidade com foto **própria** e capa oculta (faixa tonal, nada do padrão); placa sem unidade com foto e capa do padrão, e toda imagem da página respondendo 200;
- foto nova salva só no rascunho **não** aparece na página pública;
- publicação antiga (simulada na fixture anulando o snapshot) com a inicial e sem `<img>`;
- fonte auto-hospedada servida pela própria origem;
- prévia com foto, capa e enquadramento do rascunho pela rota autenticada, sem `/p/`, CSP por hash com `frame-ancestors 'self'`; imagens da prévia negadas ao anônimo.
- Testes anteriores ajustados: a CSP deixou de ser uma constante (`menuCsp` removido); o código da placa só pode aparecer nas URLs das imagens da própria placa.

### 21.3 Conferência visual com a v4c

Fixture **temporária e local** (empresa fictícia, imagens geradas a partir das ilustrações do mockup, seis placas: claro com capa, unidade com foto própria e capa oculta, escuro com assunto à esquerda, foto clara, sem capa e publicação antiga). Removida ao final, com o `.env.local` restaurado e a senha temporária do executor anulada.

| Tela | Topo do 1º botão (v4c) | M3.2 | Rolagem lateral |
| --- | --- | --- | --- |
| 320 × 568 | 331 | **331** (foto de 88 px) | não |
| 375 × 667 | 367 | **367** | não |
| 375 × 812 | 370 | **370** | não |
| 390 × 844 | 378 | **378** | não |
| 1440 × 900 | 526 | **526** (capa 1280 × 317, cantos 32 px, foto 120 px, nome 38 px, descrição em uma linha) | não |

- Claro, escuro, sem capa, foto clara e enquadramento à esquerda conferidos visualmente contra as capturas `capturas-v4c/`; foco por teclado visível (anel de 3 px).
- **Artefato do painel de navegador do app:** em algumas capturas as imagens apareciam só depois de um repaint. Num Chrome isolado (DevTools, 390 × 844 @2x, móvel) elas aparecem no primeiro quadro; não é defeito da página.
- **Diferenças intencionais em relação ao mockup:** sem o botão Google (tipo ainda não existe no catálogo implementado), sem Pix, Wi-Fi e barra P3 (fora do escopo), ícones apenas dos três tipos atuais.

### 21.4 Limitações e riscos residuais

- **Não testado em aparelho real** (iPhone/Android): `backdrop-filter`, `svh` e áreas seguras dependem do checklist de dispositivos; sem suporte, sobra só o esmaecimento e a altura `54vw`.
- **Imagens originais em tamanho cheio** (capa até 2560 px, foto 1024 px) sem variantes responsivas (`srcset`) — decisão de medição no M3.3.
- **Prévia:** mostra a identidade **padrão** do rascunho; a prévia por unidade continua no painel do editor (M2.2).
- **Fontes:** sem pré-carregamento (`<link rel=preload>` não foi adicionado); o `swap` pode mostrar a fonte do sistema por um instante na primeira visita.
- Pendências anteriores mantidas: limitação de taxa, `CONNECTION LIMIT 5` do executor, pooler/TLS, domínio público.

## 22. Incremento M3.3 local: homologação visual, responsividade e desempenho (21/11/2026)

Feito **só no ambiente local**, sem migration, mudança de permissões, reset, commit ou alteração remota. Medições em **servidor de produção local** (`next build` + `next start`) com fixture temporária fictícia. **Sem homologação em aparelho físico até a confirmação do usuário.** Pix, Wi-Fi, P3, novos tipos de botão e M4 não foram iniciados.

### 22.1 Fixture temporária para o celular

- Empresa "Homologação M3.3 (fictícia)", unidade fictícia, imagens geradas a partir das ilustrações do mockup e nove placas ativas: claro, unidade (foto própria e capa oculta), escuro com assunto à esquerda, foto clara, sem capa, publicação antiga, enquadramento extremo (foto zoom 2,5 e capa zoom 3), textos no limite (nome 80, descrição 160, 10 botões) e capa fotográfica pesada.
- Credenciais: senha **temporária** do executor do resolvedor só no `.env.local` (git-ignorado), marcada para remoção; usuário de Auth descartável com senha aleatória não guardada. Nenhum dado real.
- Remoção somente após autorização: `node <scratchpad>/visual-m33.mjs teardown` (desfaz banco, Storage, usuário, senha do executor e a linha do `.env.local`).

### 22.2 Homologação visual (Chrome, servidor de produção)

| Verificação | Resultado |
| --- | --- |
| 320 × 568, 375 × 667, 375 × 812, 390 × 844, 1440 × 900 | Topo do 1º botão 331/367/370/378/526 px, idêntico à v4c; sem rolagem lateral |
| Claro, escuro, sem capa, foto clara, assunto à esquerda | Conforme capturas `capturas-v4c/` |
| Enquadramento extremo | Foto e capa ampliadas a partir do ponto focal, sem bordas vazias |
| Textos no limite (320 px) | Nome em 4 linhas, descrição e títulos quebram dentro da pílula; sem estouro |
| Publicação antiga | Inicial e faixa tonal; sem `<img>` |
| Tablet 768 × 1024 | Capa 288 px (inalterada) |
| **Celular na horizontal 844 × 390** | **Defeito corrigido** (22.4) |
| Lighthouse (acessibilidade / boas práticas) | **100 / 100** no claro, escuro e publicação antiga. SEO 45 por `noindex` intencional |
| Foco por teclado | Anel de 3 px visível nas pílulas |

### 22.3 Desempenho

Chrome com celular emulado 390 × 844 @3x, **4G lento** e **CPU 4×**:

| Cenário | LCP | CLS | Observação |
| --- | --- | --- | --- |
| Capa típica (33 KB) — 1ª visita | **1,78 s** | 0,01 | TTFB 0,56 s (latência simulada) + capa 1,1 s |
| Capa típica — visita repetida | **1,23 s** | 0,01 → **0,00** após 22.4 | Imagens revalidam com 304 (revogação preservada) |
| Capa fotográfica pesada (354 KB, 2560 × 960) | **3,58 s** | 0,01 | 2,9 s só no download da capa |
| Textos longos | — | 0,06 → **0,04** após 22.4 | Troca de fonte em muitas linhas |

- **Imagens:** a capa de 2560 px chega inteira ao celular; o Chrome estima cerca de **330 KB desperdiçados** no caso pesado (exibida a ~1170 px úteis em 3x). A foto de 1024 px é exibida a 96 px (6,8 KB, desprezível).
- **Concorrência e memória** (`next start`, executor com `CONNECTION LIMIT 5`, capa pesada):

| Carga | Resultado | p50 / p95 / p99 | Vazão | Memória (RSS) |
| --- | --- | --- | --- | --- |
| Página, 500 pedidos, 50 simultâneos | 100% 200 | 75 / 93 / 118 ms | 709 req/s | 213 MiB |
| Imagens, 500 pedidos, 50 simultâneos | 100% 200 | 219 / 375 / 476 ms | 205 req/s | 312 MiB |
| Página, 1000 pedidos, 100 simultâneos | 100% 200 | 131 / 194 / 240 ms | 715 req/s | 261 MiB |
| Imagens, 1000 pedidos, 100 simultâneos | 100% 200 | 400 / 526 / 636 ms | 240 req/s | 365 MiB |

  Nenhum 503: o pool do executor (5 conexões) enfileira dentro do tempo limite. A memória sobe porque cada imagem é lida inteira, conferida por sha256 e copiada para a resposta; partiu de 149 MiB e não voltou ao patamar em 20 s ociosos (coleta de lixo preguiçosa, não confirmada como vazamento).

### 22.4 Problemas encontrados e correções pontuais

1. **Celular na horizontal (≥ 768 px de largura e pouca altura):** a regra de tablet fixava a capa em 288 px e o primeiro botão ficava abaixo da dobra (topo 460 px numa tela de 390). Correção: na faixa ≥ 48rem a capa também é limitada pela altura, `min(18rem, max(10rem, 40svh))`, como a v4c já fazia no celular. Resultado: capa 160 px, botão em 332 px; tablet em pé e desktop inalterados.
2. **Fontes revalidadas a cada visita** (`public, max-age=0` → 304 e novo deslocamento): arquivos renomeados com os 12 primeiros hex do sha256 do conteúdo e `Cache-Control: public, max-age=31536000, immutable` **somente** em `/fonts/menu/*.{hash}.woff2` (`next.config.ts`). Página (`no-store`) e imagens (`private, no-cache, must-revalidate`) inalteradas: a revogação continua imediata.
3. **Deslocamento na troca de fonte:** fallbacks locais `Sora Fallback` e `Plus Jakarta Sans Fallback` (Arial com as mesmas métricas ajustadas do `next/font`). Visual final idêntico; CLS do pior caso 0,06 → 0,04.

### 22.5 Proposta (não implementada): variantes responsivas das imagens

Reduzir o LCP no pior caso exige **variantes menores da capa** (por exemplo 1280 px para celular, 2560 px para desktop) e `srcset`/`sizes`. Isso é **estrutural**: novos objetos por ativo no processamento e no Storage, extensão do contrato `resolve_plate_identity_image` (variante na URL e na autorização), limpeza e testes de revogação por variante. Estimativa no caso pesado: capa de 354 KB para cerca de 90–110 KB no celular e LCP de 3,6 s para cerca de 2 s em 4G lento. **Aguarda aprovação** antes de qualquer implementação; a compressão WebP 82 homologada provisoriamente não foi alterada.

### 22.6 Segurança revalidada

- Suíte completa com os cenários do M3.1/M3.2: snapshots publicados apenas, rascunho fora da página, bloqueio, desativação, republicação e revogação de imagens (inclusive com ETag), isolamento A × B, falha do Storage, concorrência durante republicação.
- Nenhum cache novo em página ou imagem; o único cache longo é das fontes públicas versionadas.

### 22.7 Testes

| Suíte | Resultado |
| --- | --- |
| `npm test` | **135 PASS** (novos: limite de altura da capa no tablet, fontes versionadas pelo conteúdo, regra de cache, fallbacks de fonte) |
| `npm run test:dashboard` | **206 PASS**, saída 0 (com a fixture presente) |
| `npm run test:rls:api` | **104 PASS** |
| `npm run test:db` | **1621/1629 com a fixture ativa**: 8 asserções (010 nº 4; 013 nº 67–69; 016 nº 12 e 14; 021 nº 61 e 69) esperam o banco sem fixture: a senha temporária do executor (010) e contagens GLOBAIS de menus, publicações, botões e imagens que incluem as da fixture (todos confirmados como da empresa "Homologação M3.3"). O M3.3 não alterou SQL; repetir após remover a fixture (último resultado limpo: 1629 PASS no M3.2) |
| `npm run lint` / `npm run typecheck` | 0 / 0 |

### 22.8 Riscos residuais

- **Aparelhos reais:** `backdrop-filter`, `svh`, áreas seguras, fontes e desempenho real em Android/iPhone dependem da homologação manual do usuário.
- **Capa sem variantes** (22.5): LCP de até ~3,6 s em 4G lento com fotos pesadas.
- **Memória por imagem** sob carga (até ~365 MiB a 100 simultâneos) e `CONNECTION LIMIT 5` compartilhado: dimensionar na hospedagem; limitação de taxa continua pré-requisito da produção.

## 23. Nova direção visual do menu público: "Bento" (v5, 21/11/2026)

**Decisão do usuário (21/11/2026):** a Variante B v4c foi considerada datada. Entre três direções exploradas (mockups `menu-v5.html` e `comparar-v5.html` na pasta de notas: A "Placa", B "Bento", C "Pôster"), o usuário escolheu a **B — Bento**, com o "G" do Google no lugar da estrela do botão de avaliação. A direção substitui a v4c na página pública. Feito **só no ambiente local**, sem migration, sem mudança de segurança, sem commit.

### 23.1 Desenho

- **Palco:** cartão arredondado (2rem) com a capa e o nome e a descrição **sobre a foto**, em branco, com véu escuro na base e sombra de texto leve. A foto de perfil fica num quadrado arredondado no topo, com **96 px no celular e 136 px no desktop** (ampliado em 21/11/2026, a pedido do usuário, para caber um logotipo inteiro e legível; antes, 56 px forçavam recortes). Altura mínima de 20rem, limitada pela altura da tela: `min(20rem, max(13rem, 55svh))`.
- **Sem capa** (ausente ou oculta): fundo de marca (Midnight com Cobalt e um toque de Lime). **Publicação antiga:** a inicial no quadrado.
- **Links em blocos** de duas colunas: ícone no topo, título embaixo e seta ↗ no canto. Um bloco sozinho no fim ocupa a linha. No desktop são quatro colunas e o palco tem 26rem, com nome de 56 px.
- Temas claro e escuro: a página muda; o palco é sempre escuro, para garantir a leitura sobre a foto.
- **Destaque Lime reservado ao "Avaliar no Google"**, com o "G" monocromático em Lime sobre quadrado preto, como no mockup. O tipo ainda **não existe** no catálogo implementado (08F), então hoje nenhum bloco recebe destaque. Nenhuma regra de produto nova foi criada.
- Mantidos da v4c/M3.2/M3.3:
  - só HTML e CSS;
  - CSP por resposta, com o hash do enquadramento (`.ic`/`.ip`);
  - rotas de imagem aceitas;
  - fontes versionadas e fallbacks;
  - áreas seguras e movimento reduzido.

### 23.2 Problemas encontrados e corrigidos na implementação

- **320 px com palavras longas:** colunas `1fr` cresciam até o tamanho da palavra e a grade saía da tela (escondida pelo `overflow-x: clip`). A correção usa `repeat(2, minmax(0, 1fr))` e títulos com quebra segura. Abaixo de 360 px, os blocos ficam um pouco mais compactos, e "estabelecimento" cabe inteiro.
- **Celular na horizontal (844 × 390):** o palco fica com 215 px e o primeiro bloco a 237 px, visível.

### 23.3 Verificação

- **Lighthouse (celular):** acessibilidade 100, boas práticas 100.
- **Chrome em 320, 390 e 1440 px**, claro e escuro, com capa, sem capa, publicação antiga e textos no limite: sem rolagem lateral.
- `npm test` **135 PASS**, com os testes da página reescritos antes do código. Lint 0, typecheck 0. `test:dashboard` **206 PASS**, saída 0.

### 23.4 Pendências

- Botão "Avaliar no Google" com o "G" e destaque Lime: implementar com o tipo no 08F. Conferir antes as diretrizes da marca Google para o símbolo.
- A homologação em aparelho real (M3.3) passa a valer para o desenho Bento; os mesmos links da fixture já mostram o novo layout.

### 23.5 Verificação final do Bento com logotipo de 96/136 px (21/11/2026, local)

| Suíte | Resultado |
| --- | --- |
| `npm run test:dashboard` | **206 PASS**, saída 0, sem servidor concorrente |
| `npm run test:rls:api` | **104 PASS** |
| `npm test` | **135 PASS** |
| `npm run lint` / `npm run typecheck` | 0 / 0 |
| `npm run test:db` | **1622/1629**: 7 asserções globais (013 nº 67–69, 016 nº 12 e 14, 021 nº 61 e 69) contam menus, publicações e imagens da fixture ativa. A asserção 010 nº 4 passou porque o harness anulou a senha temporária do executor; a fixture foi reativada em seguida. Repetir após a remoção autorizada da fixture |

- **Logotipo** (Chrome, servidor de produção local acessado pelo IP da rede):
  - medidas: 96 px em 320 × 568, 375 × 667, 390 × 844, 667 × 375, 844 × 390 e 768 × 1024; 136 px em 1440 × 900;
  - sempre dentro do palco e sem sobrepor o nome;
  - primeiro bloco sempre visível: 264 px em 375/390 de altura na horizontal; 334 a 342 px no celular em pé;
  - sem rolagem lateral; imagens carregadas.
- **Demais layouts em 320 px, sem regressão:** textos no limite, publicação antiga (inicial), unidade (capa oculta) e sem capa.
- **Segurança e imagens, inalteradas:**
  - página `no-store`, com CSP por hash, `img-src 'self'` e `font-src 'self'`;
  - imagens `private, no-cache, must-revalidate` com ETag e CORP `same-origin`;
  - `nosniff` e `no-referrer`.
- **Lighthouse (celular, escuro):** acessibilidade 100. Boas práticas 78 apenas por HTTP no IP local (sem HTTPS); HTTPS é pré-requisito da produção.
- **Rede local:** as 9 URLs da fixture respondem 200 em `http://192.168.0.108:3000`. O acesso pelo celular depende da regra de firewall do usuário, que não foi alterada nem verificada pelo agente.

## 24. Demonstração temporária do mockup Bento v6 para o celular (21/11/2026, local)

**Pedido do usuário:** testar no celular o Bento v6 (Avaliar no Google, Pix Inteligente, Wi-Fi Inteligente e barra P3) **como demonstração**, sem implementar o 08F, o M4 nem os extras reais.

- **Rota isolada:** `public/demo/bento-v6/` (arquivos estáticos), servida em `/demo/bento-v6/index.html` pelo `next start` local.
  - Sem banco, Storage, sessão, resolvedor ou `/p/{codigo}`.
  - `next.config.ts`, CSP da página pública, editor, publicações e migrations **não foram alterados**.
  - **TEMPORÁRIA:** remover com autorização do usuário, com a fixture do M3.3, e **nunca commitar** `public/demo/`.
- **Conteúdo:** o mockup `menu-v6.html` com dados **fictícios** e o selo visível "Demonstração · dados fictícios · não pague".
  - Pix: chave `pix@cafeexemplo.example`, domínio reservado `.example`, inexistente. Aviso no painel: nenhum pagamento é possível.
  - Wi-Fi: rede `CafeExemplo-Visitantes`, também fictícia.
  - Capa e logotipo enviados pelo usuário.
- **Pix:** BR Code estático EMV com CRC16-CCITT (conferido pelo vetor `123456789` → `29B1`) e valor opcional. O código e o QR são regenerados a cada valor.
- **QR Codes reais:** biblioteca `qrcode-generator` 1.4.4 (MIT), baixada do registro npm com autorização do usuário.
  - Integridade sha512 conferida; sem chamadas de rede nem `eval`.
  - Cópia local apenas na pasta da demonstração, com `/* eslint-disable */`, **sem** entrar nas dependências do projeto.
  - Sem CDN.
- **Cópia no celular:** a demonstração é servida por HTTP no IP da rede, um contexto não seguro em que `navigator.clipboard` fica indisponível.
  - Incluída a alternativa por seleção + `execCommand("copy")`, disparada pelo toque.
  - Se o navegador recusar, o painel mostra o código para cópia manual.

### 24.1 Verificação (Chrome emulado, pelo IP da rede = mesmo contexto do celular)

| Item | Resultado |
| --- | --- |
| Arquivos da demonstração e as 9 URLs da fixture | 200 em `http://192.168.0.108:3000` |
| Pix | Abre por toque e gera o código e o QR para R$ 19,90. "Copiar código" confirma com a alternativa e mostra os passos. Fecha pelo X com o foco devolvido ao botão da barra |
| Wi-Fi | Senha sob demanda; "Copiar senha" confirma; abas iPhone e Android; QR de conexão real |
| 320 × 568, claro e escuro | Sem rolagem lateral; rótulos da barra inteiros; selo fora da capa |
| 844 × 390 (horizontal) | Painel cabe na tela (342 de 390 px), rola até o fim, botão fechar visível, barra visível |
| 1440 × 900 | Painel central com o QR ao lado |
| `npm test` / `lint` / `typecheck` | 135 PASS / 0 / 0 |

### 24.2 Limitações

- **Não testado** em aparelho físico: teclado virtual real (iOS/Android), áreas seguras com notch e barra de gestos, leitura dos QR por apps de banco e câmera, e cópia no Safari.
- O BR Code segue a estrutura EMV do Pix estático, mas a **homologação pelo padrão vigente do Banco Central** continua pendente (decisão do produto).
- Mockup com JavaScript. A página pública real continua **sem JavaScript**, e levar os extras para lá exige decisão de CSP, armazenamento por unidade e publicação (item "implementação real" pendente de aprovação).
- Rotas de botões e links da demonstração não navegam (`#`).

## 25. Placa de laboratório para o primeiro teste físico NTAG215 (21/11/2026, local)

- **Diagnóstico:** o fluxo existe completo no Dashboard:
  - cadastro em `/admin/empresas/{id}`, com o código gerado no servidor;
  - associação a um Menu Digital em `/app/nfc/{placa}`;
  - ativação em `/admin/empresas/{id}`.

  Exige um ADMIN_ADSCOM logado. O agente não usa a senha das contas do usuário, e a empresa da fixture tem três menus chamados "Café Exemplo". **O usuário escolheu a preparação técnica.**
- **Preparação técnica (mesmos caminhos do Dashboard):**
  - script descartável com um ADMIN de laboratório (senha aleatória não guardada);
  - inserção da placa pelo cliente autenticado (RLS), com o gerador oficial `generatePublicCode` (16 bytes, 22 caracteres);
  - `nfc_configure_plate_menu` com o menu "Café Exemplo" **claro** da fixture M3.3 (capa e logotipo do usuário), seguido de `nfc_activate_plate`;
  - sem unidade (identidade padrão), sem bloqueio e sem senha.
  - A placa e o ADMIN ficam registrados no estado da fixture e são removidos com ela.
- **URL gravada na placa:** `http://192.168.0.108:3000/p/{codigo}` (50 bytes; NTAG215 tem 504 bytes úteis).
  - Validada pela rede local: 200 `no-store`, CSP por hash, tema claro, `h1` "Café Exemplo", capa (85 KB) e logotipo (27 KB) entregues, HEAD 200, query ignorada.
- **Limitações:**
  - a URL depende do IP local (DHCP) e do servidor de produção local ligado; fora do Wi-Fi da casa (4G) não abre;
  - HTTP sem TLS: na produção a placa deve ser regravada com a URL HTTPS do domínio definitivo; o chip fica regravável, sem bloqueio permanente nem senha.

## 26. Direção "Chegada" do menu público — etapa 1 (23/11/2026, local)

**Decisão do usuário (23/11/2026).** A direção "Chegada" foi aprovada e substitui o Bento (seção 23). Proposta visual: https://claude.ai/artifact/H7dSsVmqz5Arm7X9AsinXB.

Decisões aprovadas junto com ela:
- Google como ação-herói;
- "cor do lugar";
- folhas de Pix e Wi-Fi com atalhos de valor no Pix;
- botões vivos;
- script próprio carregado em todos os menus.

Implementação por etapas:
1. estrutura;
2. efeitos só em CSS;
3. script em todos os menus, nova folha do Pix e atalhos de valor;
4. cor do lugar (migration).

O Wi-Fi depende do 08F.3.

**Etapa 1 implementada** (`src/lib/nfc/public-resolver-response.ts`, sem migration):
- **Palco.** A capa vai de ponta a ponta, presa ao topo; sem capa, aparece a aurora de marca.
- **Folha.** O menu sobe por cima da foto, com o rastro de luz no topo e a foto de perfil (88 px; 112 px no desktop) encaixada na borda.
- **Três níveis de botão:**
  - o 1º botão é a ação-herói; o Google, quando publicado, já vem na posição 1 pelo banco, com o rótulo padronizado e estrelas em contorno;
  - até 4 atalhos em grade (o atalho que sobra sozinho ocupa a linha);
  - o restante em lista.
- **`data-tipo` em cada link**, preparado para os gestos de ícone da etapa 2.
- **Chegada**, somente em CSS: a foto se abre em círculo a partir da base, a folha pousa e as ações sobem em onda.
- **Rolagem**, também em CSS:
  - a foto recua e escurece e um cabeçalho compacto (decorativo, `aria-hidden`) aparece, com `animation-timeline: scroll()`;
  - sem suporte, a página fica estática;
  - tudo é desligado com `prefers-reduced-motion`.
- **Desktop.** Foto fixa à esquerda e folha à direita.
- **Acento.** Cobalt até a etapa 4. O bloco Acid Lime do Google foi substituído pela ação-herói.
- **Restrições mantidas:**
  - CSP inalterada (estilos por hash, sem `style=""`);
  - sem JavaScript nos menus sem Pix ou Wi-Fi;
  - prévia autenticada e página pública com o mesmo renderizador.
- **Testes atualizados para a nova marcação:**
  - `tests/nfc-menu-public-page.test.mjs`, com os níveis para 2, 4, 6 e 10 botões;
  - `tests/nfc-menu-editor.test.mjs`;
  - HTTP do Google e da imagem pública.
- **Verificação no navegador:**
  - claro sem capa, escuro com capa, 320 px com cinco botões e desktop 1280 px;
  - sem rolagem horizontal;
  - cabeçalho compacto aparece ao rolar.

### 26.1 Etapa 2 — microinterações e identidade das plataformas (24/11/2026, local)

Só apresentação, em `src/lib/nfc/public-resolver-response.ts`. Sem backend, banco, migration nem JavaScript novo. A CSP não mudou.

- **Identidade das plataformas.**
  - `menuBrandOf(url)` reconhece pelo host do link: WhatsApp (`wa.me`, `whatsapp.com`), Instagram, Facebook, TikTok, YouTube, LinkedIn e Maps (`maps.app.goo.gl`, `maps.google.com`, `google.com/maps`).
  - Exige HTTPS. Vale também para subdomínios, mas não para imitações como `instagram.com.evil.example`.
  - Vale SOMENTE para botões do tipo publicado `WEBSITE`, com o atributo `data-marca`. O ícone fica no traço da ADSCOM e a cor da marca vai só no quadro do ícone.
  - Rótulo, tipo e destino publicados ficam inalterados. Isso não cria os tipos novos do 08F: WhatsApp e Instagram como tipos próprios continuam fora de escopo.
- **Microinterações em CSS** (só `transform` e `opacity`):
  - mola ao tocar: o bloco afunda e volta;
  - gesto do ícone por tipo ou plataforma: talheres balançam, agenda vira a folha, globo gira, plataformas saltam ou pulsam;
  - seta e ícone respondem ao hover;
  - sombra na cor do acento.
- **Ação-herói.**
  - Borda de luz por `@property --ang` + `conic-gradient` + máscara: duas voltas após a chegada e contínua no hover ou foco.
  - Brilho na cor do acento.
  - Estrelas do Google acendem em sequência logo após a chegada e no hover, toque ou foco.
- **Chegada.** Uma onda de luz nasce na base da tela (`body::after`), onde o celular tocou a placa.
- **Acessibilidade.**
  - `prefers-reduced-motion` desliga toda animação e transição;
  - foco por teclado mostra a borda de luz e as estrelas;
  - nenhum texto novo para leitor de tela.
- **Limitação conhecida.** No iOS, `:active` sem JavaScript pode não disparar o gesto no toque; o hover e o foco funcionam. A etapa 3 (script em todos os menus) cobre o toque.
- **Testes.** Em `tests/nfc-menu-public-page.test.mjs`:
  - casos de host, incluindo imitações, `http` e tipo não `WEBSITE`;
  - presença das regras de movimento;
  - `reduced-motion` como última regra.
- **Verificação no navegador** (375 px, claro e escuro, página temporária removida depois):
  - ícones de WhatsApp, Instagram, Maps e TikTok reconhecíveis;
  - estrelas e borda de luz no hover;
  - sem rolagem horizontal.
- **Pendente:** conformidade de uso das marcas de terceiros (Google, WhatsApp, Instagram etc.) antes da produção, junto da pendência já registrada do "G".

### 26.2 Etapa 3: toque, script em todos os menus e serviços (24/11/2026, local)

Só apresentação. Sem backend, banco, permissões, publicações nem migration. O Wi-Fi continua fora (08F.3).

- **Script próprio em TODOS os menus** (decisão aprovada):
  - um único `<script src="/menu/extras.<hash>.js" integrity nonce defer>` no fim da página;
  - CSP `script-src 'nonce-…'` por resposta; `connect-src 'self'` continua SOMENTE com Pix;
  - barra, painéis, `#vivo` e o CSS dos extras só aparecem com extras;
  - sem o script, a página continua completa;
  - prévia autenticada e página pública usam o mesmo renderizador.
- **Toque sem depender de hover:**
  - o script marca `.toca` no `pointerdown` e no Enter/Espaço, disparando o gesto do ícone, as estrelas e a borda de luz do Google;
  - cria a onda no ponto exato do toque, com posição por variáveis CSS via CSSOM, nunca `style=""` no HTML;
  - os efeitos de hover passaram para `@media (hover:hover) and (pointer:fine)`, para não "grudarem" no celular;
  - luz que segue o cursor somente com mouse.
- **Continuidade:**
  - ao seguir um link do menu, a folha recua de leve (`.saindo`), sem atrasar a navegação;
  - o efeito é desfeito no `pageshow` (voltar pelo histórico).
- **Serviços (Pix):**
  - dock translúcido e neutro, que chega depois da folha; o ícone gira no toque;
  - a folha nasce da pílula tocada (deslocamento e escala calculados a partir do gatilho);
  - atalhos de valor opcionais R$ 10 / 20 / 50: preenchem o campo e geram o QR como se o valor fosse digitado;
  - o valor "rola" ao mudar;
  - o QR anterior desfoca e o novo surge em varredura diagonal;
  - "Copiado" ganha a cor de destaque, solta faíscas e dá uma vibração curta no Android.
- **Movimento reduzido:** desliga onda, faíscas, nascimento da folha e todas as animações e transições.
- **Testes:**
  - unitários e HTTP passaram a exigir exatamente UM script, o próprio, com nonce da resposta e integridade;
  - CSP exata com `script-src` por nonce; `connect-src` só com Pix;
  - atalhos de valor e regras de toque e hover.
- **Verificação no navegador** (375 px, toque simulado com `pointerType: touch`):
  - `.toca`, gesto e onda funcionando;
  - nascimento da folha;
  - atalho R$ 20 gera o BR Code com `540520.00`, com a cópia travada durante a geração;
  - varredura do QR, faíscas e anúncio "Pix Copia e Cola copiado.";
  - foco volta à pílula;
  - sem erros de console ou de CSP.
- **Valores dos atalhos (10/20/50):** escolha inicial da implementação, ajustável quando o produto definir valores por segmento.

**Ajuste de 24/11/2026: pedido do usuário por uma experiência mais limpa, discreta e profissional.**

Removidos:
- **Atalhos de valor do Pix** (R$ 10/20/50). Eram uma decisão aprovada, retirada agora a pedido: menos elementos na folha.
- **Efeitos do Pix:** nascimento da folha a partir da pílula (volta a subida simples), varredura do QR (agora um esmaecimento curto), valor que "rola", faíscas e vibração ao copiar ("Copiado" fica neutro).
- **Giro do ícone no dock.**
- **Efeitos automáticos do menu:** anel de luz na chegada, voltas automáticas da borda do Google e sequência automática das estrelas.
- **Gestos variados dos ícones** (talheres, agenda, globo, salto, pulso), substituídos por uma única elevação de 2 px.
- **Luz que segue o cursor.**

Suavizados:
- toque em 98% de escala, sem repique;
- onda do toque com 14% de opacidade;
- sombra do herói mais leve.

A borda de luz do Google aparece só no foco do teclado e no mouse; as estrelas se preenchem ao tocar, no foco ou no mouse.

Mantidos:
- script próprio em todos os menus;
- `.toca` para o toque sem hover;
- hover só com mouse;
- onda discreta;
- leve recuo da folha ao sair.

Os testes da etapa 2 passaram a exigir a ausência das animações removidas.

### 26.3 Etapa 4: cor do lugar (24/11/2026, local, SEM banco)

**Restrição do usuário:** nenhum campo novo, alteração de banco ou migration. O plano original (calcular a cor no upload e congelá-la no snapshot da publicação) foi adaptado e não grava nada.

- **Origem da cor.** É recalculada a partir das imagens JÁ PUBLICADAS:
  - primeiro a foto de perfil, onde a marca costuma estar;
  - a capa como reserva;
  - sem cor marcante, o Cobalt da ADSCOM.
- **Leitura.** Na página pública, pelo executor do resolvedor + identidade leitora, as mesmas permissões e regras da entrega pública de imagens (`resolve_plate_identity_image`). Na prévia, a imagem do RASCUNHO é lida com o JWT do usuário, como na rota autenticada do editor.
- **Memória por versão** (`PROFILE:<versão>`, até 500). A versão é o prefixo do sha256, então o conteúdo é imutável.
- **Prazo de 900 ms.** Falha ou demora: Cobalt. Nunca atrasa nem derruba o menu.
- **Extração** (`src/lib/nfc/place-color.ts`, pura, e `place-color-server.ts`, com Sharp):
  - a imagem é reduzida a 48 px;
  - pixels opacos e saturados vão para faixas de matiz;
  - ignora branco, preto e cinza, e manchas com menos de 3% da área.
- **Guarda de contraste por tema:**
  - acento da ação-herói com texto ≥ 4.5:1 (branco ou Midnight, o que der mais contraste; a luminosidade é ajustada se preciso);
  - "tinta" do acento (ícones, bordas, foco, rastro de luz) ≥ 3.5:1 sobre a folha e os blocos;
  - saturação limitada a 82%, para não gritar em blocos grandes.
- **Aplicação:**
  - bloco `<style>body.<tema>{--accent;--on-accent;--accent-ink;--focus}</style>` por resposta, com hash na CSP;
  - somente cor hexadecimal validada; qualquer outro valor é ignorado;
  - a aurora sem capa usa a cor do lugar;
  - o Google continua em primeiro, com a ação-herói na cor do lugar;
  - o dock e a folha do Pix seguem neutros.
- **Integridade da homologação após a limpeza da etapa 3:**
  - 1 empresa, 1 unidade, 10 placas ativas, 8 menus publicados, 18 publicações, 8 imagens e 1 versão do Pix;
  - placa LAB em MENU na unidade fictícia;
  - 0 fixtures de teste restantes.
- **Resultado nos menus da fixture:**
  - LAB: azul do logotipo;
  - Café escuro: marrom do logotipo;
  - menus com o grão bege: bege com texto escuro;
  - publicação antiga sem foto: Cobalt.
  - A primeira resposta custou cerca de 0,36 s; as seguintes vêm da memória.
- **Testes:**
  - `tests/nfc-place-color.test.mjs`: imagens sintéticas; contraste AA com 9 cores nos dois temas; memória por versão; falha e demora;
  - renderizador: bloco por resposta, hash na CSP e cores inválidas ignoradas.
- **Verificação visual:** amarelo/claro, vermelho/escuro, Café e Padaria, em 375 px.
- **Status (24/11/2026):** aprovada pelo usuário como PROTÓTIPO LOCAL. Implementação preservada; nenhuma migration.
- **PENDÊNCIA DE INTEGRAÇÃO com o contrato de publicações imutáveis:**
  - **Problema:** a cor do lugar NÃO faz parte do snapshot da publicação. Ela é derivada no servidor, a cada resposta, das imagens publicadas.
  - **Consequência:** mudar o algoritmo (limiares, faixas de matiz, guarda de contraste, ordem perfil/capa) ou a biblioteca de imagem (Sharp) muda a aparência de menus JÁ publicados, sem nova publicação. Isso diverge do princípio de que o visitante vê exatamente o que foi revisado e confirmado.
  - **Mitigação atual (parcial):** as imagens de cada versão são imutáveis (sha256) e o resultado fica em memória por versão. A divergência só ocorre quando o código muda.
  - **Decisão pendente:** fica com a frente técnica. Não resolver de forma autônoma: nada de alterar backend, banco ou regras de publicação. Caminhos possíveis, a avaliar:
    - congelar a cor calculada no snapshot da publicação (campo novo + migration);
    - versionar o algoritmo e registrar a versão na publicação;
    - permitir que o estabelecimento confirme ou ajuste a cor no Dashboard antes de publicar.
  - Até a decisão, não tratar a cor do lugar como parte do contrato publicado nem levá-la à produção.
- **SOLUÇÃO APROVADA pelo usuário (24/11/2026). IMPLEMENTADA localmente no mesmo dia (ver 26.4):**
  - **Dados** (migration aditiva única):
    - `nfc_menus` e `nfc_menu_publications` ganham `accent_color`, `accent_on_color` e `accent_ink_color`;
    - as três juntas ou nenhuma (nenhuma = Cobalt ADSCOM), em `#RRGGBB`;
    - contraste validado no banco: texto da ação-herói ≥ 4.5:1 e tinta ≥ 3.5:1 sobre a folha do tema;
    - a publicação já é imutável pelo gatilho existente.
  - **Fluxo**, reaproveitando os mecanismos atuais:
    - o conteúdo de `nfc_save_menu_draft` ganha `"accent": null | {"color","onColor","inkColor"}`;
    - mudar a cor avança `draft_revision`, então `nfc_publish_menu` continua exigindo a revisão confirmada (PT409), sem parâmetro novo;
    - `publish_menu` copia o trio;
    - `menu_public_state`, `resolve_plate_effective` e `nfc_menu_draft_status` devolvem o trio, redefinidos com o mesmo dono e as mesmas permissões (padrão do 08F.1);
    - `readPublicMenu` aceita a chave nova validada.
  - **Editor:** cartão "Cor do menu" com três opções:
    - usar a sugestão extraída da foto de perfil ou da capa do RASCUNHO (`place-color-server.ts`);
    - usar o padrão ADSCOM;
    - escolher outra cor, ajustada pela guarda de contraste.
    O servidor calcula o trio para o tema do rascunho a cada salvamento. A prévia usa o trio do rascunho, e a revisão de publicação mostra a amostra.
  - **Página pública:**
    - o renderizador usa o trio publicado, sem calcular nada;
    - a extração em tempo real SAI de `/p/{codigo}`;
    - publicações antigas (sem trio) mostram o Cobalt de forma estável;
    - não há preenchimento retroativo: os menus da fixture voltam ao Cobalt até serem republicados com a cor escolhida.
  - **Menus compartilhados:** a cor é do menu, uma só para todas as unidades. Cor por unidade fica como extensão futura do retrato por unidade (M2.2).
  - **Testes:**
    - pgTAP `024` (regras, contraste por tema, revisão/PT409, cópia na publicação, imutabilidade, resolvedor só com a publicação vigente, publicação antiga, isolamento, permissões);
    - unitários (editor, recálculo ao trocar o tema, renderizador usando o trio como veio, resolvedor estrito);
    - HTTP (sugestão → salvar → prévia → revisão com amostra → publicar → página pública igual ao banco; rascunho não altera o público; rota pública sem leitura de imagem para cor; publicação antiga em Cobalt);
    - regressão completa.


### 26.4 Cor do menu confirmada e congelada na publicação (24/11/2026, local)

O usuário autorizou implementar a solução aprovada nesta sessão, com migration local. A migration está pendente no remoto e nada foi commitado. Resolve a pendência de integração da 26.3.

- **Migration `20261124000100_nfc_menu_accent.sql`** (aditiva, local):
  - funções puras `nfc_private.hex_luminance`, `color_contrast` e `is_menu_accent` (WCAG; mesmo resultado do TypeScript, por exemplo 6,4197 para Cobalt/branco);
  - colunas `accent_color`, `accent_on_color` e `accent_ink_color` em `nfc_menus` e `nfc_menu_publications`, com CHECK: trio inteiro ou nada, `#RRGGBB` maiúsculo, texto ≥ 4.5:1, tinta ≥ 3.5:1 sobre a folha do tema;
  - permissões: `update` (dono dos menus), `insert` na publicação (dono dos menus) e `select` na publicação (dono do resolvedor);
  - EXECUTE das funções puras também para `nfc_configuration_owner`, porque a CHECK roda como o papel que grava a linha (`scope_revision`);
  - redefinidas, com o mesmo dono e as mesmas permissões, `save_menu_draft` (chave `accent` OPCIONAL: ausente = mantém), `menu_draft_status` (devolve `accent`), `publish_menu` (copia o trio) e `resolve_plate_effective` (trio da publicação VIGENTE; nunca o rascunho);
  - `menu_public_state` não foi alterada.
- **Aplicação:**
  - `place-color.ts`: `menuAccentFrom`, idempotente (salvar de novo não muda a cor), `isMenuAccentFor`, a mesma regra do banco, e `menuAccentCss`;
  - `menus.ts`, `menu-editor.ts` (rascunho, prévia e entrada do editor: `""` = padrão, hexadecimal = trio calculado no servidor para o tema) e `public-resolver.ts`, que valida o trio de forma estrita;
  - o renderizador usa o trio recebido sem calcular nada;
  - a extração em tempo real SAIU de `/p/{codigo}` e da prévia;
  - `place-color-server.ts` mantém só `placeColorFromBytes`, para a sugestão no editor.
- **Dashboard:**
  - cartão "Cor do menu" no editor: Sugestão da foto (do rascunho, lida com o JWT do usuário), Padrão ADSCOM ou Outra cor, com amostra do botão principal e dos ícones;
  - linha "Cor do menu" na revisão de publicação (hoje × após publicar).
- **Publicações antigas:** sem trio, mostram o Cobalt de forma estável. Não há preenchimento retroativo: os menus da fixture voltaram ao Cobalt até serem republicados com a cor escolhida.
- **Testes:**
  - pgTAP `024` (47 asserções); `013`, `014` e `021` atualizados para a chave `accent` no contrato;
  - unitários: `nfc-place-color`, renderizador com o trio exato, resolvedor estrito, editor;
  - HTTP `scripts/test-nfc-menu-accent-http.mjs`: editor → cor inválida recusada → trio gravado → prévia → revisão → publicação → página pública igual ao banco → rascunho não altera o público → padrão ADSCOM só após nova publicação.

**Homologação visual do cartão "Cor do menu" (25/11/2026, local):**
- **Ambiente separado da fixture M3.3:** empresa "Homologação Cor do Menu (fictícia)" (`786ba330-a345-4e97-aa34-7b95da602071`), usuário de teste local `homolog-cor-…@example.test` (CLIENTE; credencial aleatória fora do repositório) e menu "Clínica Verde (homologação)" (`89ed9845-416d-413f-8f8b-9acb79980cc5`), sem publicação. A fixture e a placa LAB não foram alteradas nem republicadas.
- **Verificado no navegador, em desktop 1280 px e celular 375 px:**
  - sugestão extraída de um logotipo fictício verde-água enviado pelo formulário real de foto (`#1F8E7C`, texto escuro porque o branco não alcança 4,5:1);
  - "Outra cor" com amostra ao vivo;
  - troca para o tema escuro, com a tinta clareada para `#E41235`;
  - prévia com o bloco de cor do rascunho;
  - revisão com a linha "Cor do menu" (hoje × após publicar);
  - sem rolagem horizontal; opções com 44 px de altura.
- **Privilégios confirmados:**
  - as três funções de contraste são INVOKER, IMMUTABLE, `search_path` vazio, com EXECUTE só para `postgres`, `nfc_menu_owner` e `nfc_configuration_owner` (nada para PUBLIC, anon, authenticated ou service_role);
  - colunas de cor: SELECT para `authenticated` sob RLS (como as demais colunas), UPDATE/INSERT só do dono dos menus, SELECT da publicação só do dono do resolvedor.
- **Correção de baixo risco:** a regra deixou de reduzir a saturação (antes limitada a 82%), que alterava a cor escolhida (`#C8102E` virava `#C51330`). Agora a cor da marca é gravada exatamente; a luminosidade só é ajustada em extremos ou quando o contraste exige. Isso não afeta cores já publicadas, que estão congeladas no snapshot.
- **Remover o ambiente de homologação depois da avaliação:** apagar o menu, a empresa e o usuário de teste com a limpeza local do harness, somente com autorização.

**Acabamento de design para a V1 Comercial (25/11/2026, local, sem banco):**
- **Selos monocromáticos:** todos os ícones dos atalhos e da lista são selos circulares, pretos com símbolo branco no tema claro e o inverso no escuro. Com isso, as logos das plataformas não destoam dos demais ícones.
- **Logos das plataformas:** Instagram, TikTok, WhatsApp e Maps com traço fino; Facebook, YouTube e LinkedIn sólidos. As cores originais das plataformas foram removidas. O selo não muda no hover nem no toque. A ação-herói mantém a cor do menu, também em círculo.
- **Barra inferior:** com dois serviços, no celular mostra só "Pix" e "Wi-Fi", em vez de rótulos cortados. O nome acessível continua completo. No computador, a barra acompanha a coluna do menu e não cobre a foto.
- **Miniatura do topo:** a classe passou a ser `.ft`. A classe `.mini`, do botão "Copiar" dos painéis, anulava a imagem.
- **Ajustes finos:** os atalhos ficaram mais compactos, e o nome da rede no painel do Wi-Fi usa a fonte de título. A senha continua monoespaçada.
- **Paleta ADSCOM nos detalhes:**
  - **Tema escuro:** a página usa o fundo Midnight Black `#030407`. A tinta da cor do menu só ganha contraste, porque a validação usa a folha `#161921`.
  - **Pix e Wi-Fi:** os ícones da barra inferior e do cabeçalho dos painéis usam Electric Cobalt Blue `#1558C9`, com símbolo branco (6:1). Esses serviços são da ADSCOM.
  - **Acid Lime `#D4FF24`, só em toques pontuais:** confirmação de "Copiado/Copiada", com texto Midnight (17:1); seleção de texto; e o ponto da marca no rodapé, que já existia.
  - **Rodapé:** "Powered by **ADSCOM**", com o nome em destaque.
  - **Tema claro:** o fundo continua `#F7F7F4`, visualmente igual ao Soft White. Isso preserva a validação de contraste das cores já publicadas.
  - **"Avaliar no Google":** usa sempre o Acid Lime `#D4FF24`, com texto, selo do "G" e seta em Midnight Black (17:1), em qualquer cor de menu e nos dois temas. Os demais botões em destaque continuam na cor do menu.
- **Revisão final da experiência (26/11/2026, local, só apresentação):** a revisão percorreu o fluxo no celular nos temas claro e escuro e conferiu os painéis Pix e Wi-Fi com as diretrizes de interface. Ajustes:
  - `meta theme-color` acompanha o tema (`#F7F7F4` no claro, `#030407` no escuro), e a barra do navegador do celular agora combina com a página;
  - chave Pix, rede e senha não quebram mais no meio: quando o valor não cabe, ocupa a linha inteira e o botão "Copiar" desce;
  - os botões dos painéis ganharam estado de mouse, ativo só com mouse.
