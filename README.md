# ADSCOM Dashboard

SaaS B2B multiempresa para acompanhar a presença e a evolução digital dos clientes da ADSCOM. ENTRAR, ESTRUTURAR e CRESCER são estágios; SOLUTIONS é uma vertical de tecnologia.

A fundação das Etapas 01–07 está implementada: login/logout, sessão SSR, isolamento por RLS, contexto de empresa, shell do dashboard e administração mínima. A Etapa 08 consolida documentação e validações; veja o [relatório](docs/consolidacao.md). Desde a unificação das frentes (30/11/2026), o painel tem navegação por espaços, NFC completo (placas, menus, Pix, Wi-Fi, métricas e protótipo da Loja), Configurações em leitura e a inteligência local com dados simulados e identificados; Agent e Solutions são páginas "em breve". Não há integrações externas.

A Etapa 09 estabeleceu Organization → Locations, mantendo a empresa como tenant. A Etapa 10A acrescenta listagem, cadastro e renomeação de unidades na empresa administrativa, exclusivos de ADMIN_ADSCOM. Não há exclusão, transferência ou gestão de unidades pelo cliente. Fluxo e roteiro de revisão em [administração](docs/administracao.md).

## Executar localmente

Requisitos: Node **24.14.1** (`.nvmrc`), npm **11.11.0** e, para banco/testes locais, Docker Desktop com contêineres Linux em execução. Dependências diretas têm versões exatas e lockfile.

```sh
npm ci
```

Copie `.env.example` para `.env.local` somente se o arquivo local ainda não existir. Preencha localmente `NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` do mesmo ambiente. O exemplo versionado tem valores vazios; arquivos reais de ambiente são ignorados. Nunca use secret key, service_role ou senha de banco nessas variáveis. Opcional, somente servidor: `NFC_PENDING_COOKIE_SECRET` (32 bytes aleatórios em Base64URL, 43 caracteres; gerar com `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`) habilita a recuperação cifrada de bloqueios com resultado incerto; sem ela, a recuperação fica desativada com segurança. Nunca versionar o valor nem usar prefixo `NEXT_PUBLIC_`. Também somente servidor: `NFC_RESOLVER_DATABASE_URL`, conexão PostgreSQL do papel `nfc_resolver_executor` usada pelo resolver público `/p/{codigo}` (nunca `postgres` nem `service_role`; o resolver recusa credencial privilegiada). Sem ela, o resolver responde 503. A senha desse papel não existe nas migrations e só é definida por operação local de teste ou autorizada.

Página comercial `/` (opcionais, somente servidor, sem prefixo `NEXT_PUBLIC_` e sem valores reais versionados): `ADSCOM_WHATSAPP_NUMBER`, só dígitos no formato 55 + DDD + 9 + 8 dígitos, ativa o botão "Falar no WhatsApp"; sem ele, a página mostra "Canal de contato a definir" e não cria link. `ADSCOM_SITE_URL`, origem HTTPS pública da página (sem caminho; HTTP só para `localhost`), habilita imagem de compartilhamento, `og:url` e URL canônica; sem ela, esses metadados não são publicados. O domínio definitivo e o número comercial ainda não foram definidos. Detalhes em [identidade visual e página comercial](docs/identidade-visual.md).

Para Supabase local, execute `npm run db:start` e obtenha a URL e a Publishable Key locais no Studio/CLI. A inicialização pode baixar imagens e aplicar migrations no primeiro provisionamento; `npm run db:migrate` aplica apenas migrations locais pendentes. Detalhes em [Supabase](docs/supabase.md). Não é necessário login/link da CLI para o ambiente local.

```sh
npm run dev
```

Abra [localhost:3000](http://localhost:3000). `/` é a página comercial pública do ADSCOM NFC e funciona sem Supabase; `/login`, `/app` e `/admin` exigem configuração e serviço acessível. Use uma conta Auth existente com e-mail/senha: não há cadastro de usuários na aplicação. Pare com Ctrl+C; `npm run db:stop` encerra a stack local.

## Papéis e navegação

**Regressão com homologação NFC preservada (08F.1):** use `npm run test:dashboard -- --preserve-resolver-credentials` enquanto a fixture M3.3 estiver mantida. Essa opção valida e reutiliza somente a conexão local existente `NFC_RESOLVER_DATABASE_URL`, sem trocar ou remover a senha do executor. Sem ela, o harness interrompe antes das fixtures se o executor já tiver senha. Uma conexão indisponível exige diagnóstico e autorização específica para qualquer ajuste de credencial; não remover a fixture nem anular a senha para executar testes. Resultados atuais e diferenças do pgTAP em [Supabase](docs/supabase.md#validação-local-do-08f1--22112026).

- **CLIENTE:** acessa somente empresas às quais está vinculado. Empresa única é selecionada automaticamente; múltiplas exigem seleção. A preferência sobrevive ao refresh em cookie de sessão e é revalidada no servidor/RLS.
- **ADMIN_ADSCOM:** papel global concedido por procedimento administrativo controlado, nunca pelo formulário. Acessa `/admin`, cadastra empresas e vincula/remove usuários Auth existentes por UUID. Remover vínculo preserva a conta Auth e outros vínculos.

Sem vínculo nem papel global, a conta não acessa empresas. A aplicação usa a sessão normal do usuário e chave publicável nessas operações.

## Validar

| Comando | O que verifica |
| --- | --- |
| `npm run lint` | ESLint, sem warnings permitidos |
| `npm run typecheck` | Tipos de rotas e TypeScript estrito |
| `npm test` | Configuração, credenciais, seleção de empresa e entradas administrativas |
| `npm run test:db` | Asserções pgTAP no Supabase local (fundação, unidades, canais digitais e NFC). Última execução registrada: 1.242 asserções em 14 arquivos, aprovadas em 16/11/2026; o total muda conforme novos testes |
| `npm run test:rls:api` | Isolamento pela API com JWTs de usuários locais, incluindo canais digitais |
| `npm run test:dashboard` | HTTP/RLS, login, shell, seleção, logout **e administração** |
| `npm run build` | Build de produção |
| `git diff --check` | Problemas de whitespace no diff rastreado |

Testes de banco/HTTP exigem Supabase local já iniciado e migration aplicada; criam e removem fixtures descartáveis. Nunca executá-los contra o remoto. `test:dashboard` requer a porta 3106 livre e gera `.next` com configuração local injetada no processo, sem modificar `.env.local`. **Não execute dev/build/test:dashboard simultaneamente.** Faça `npm run build` depois de `test:dashboard` para restaurar o build com a configuração habitual; `npm start` serve esse build. Testes HTTP não substituem revisão visual/hidratação no navegador.

## Stack e estrutura

Next.js 16.4.6 (App Router), React 19.3.0, TypeScript 5.9.3, Tailwind 4.3.3, Supabase Auth/PostgreSQL e SDK SSR. Scripts, versões e dependências completas em [package.json](package.json).

**Alertas conhecidos de dependências (11/11/2026).** A atualização para Next.js 16.4.6 (com `sharp` 0.35.5, `source-map-js` 1.2.2 e `zod` 4.6.7) eliminou todos os alertas críticos e altos. Restam 7 alertas **moderados** do `npm audit`, todos do mesmo advisory: DoS por amplificação de padrões no `minimatch` 10.2.6 (GHSA-g3hv-75wg-m249, afetado `>=7.0.0 <11.0.1`), presente somente na cadeia de **desenvolvimento** `eslint-config-next` → `typescript-eslint` 8.70.1 → `@typescript-eslint/typescript-estree` (os demais seis alertas são esses pacotes intermediários). Risco: não explorável em runtime — o código não é carregado pelo servidor nem pelo navegador; só o lint o executa, com padrões de arquivo do próprio projeto. Não há versão corrigida do `typescript-eslint` (8.72.2, a mais recente, ainda está na faixa afetada) e a correção exigiria `minimatch` 11 (major); não forçar `npm audit fix --force`. Reavaliar quando o `typescript-eslint`/`eslint-config-next` publicarem versão corrigida. Com o Next.js 16.4.6, Route Handlers não preservam `Content-Length` (GET usa `Transfer-Encoding: chunked`; HEAD sai sem tamanho); os testes comparam status e demais cabeçalhos entre GET e HEAD.

```text
src/app/(auth)/login/       # login e Server Action
src/app/(cliente)/app/     # shell e seis páginas placeholder
src/app/(admin)/admin/     # empresas, vínculos e unidades
src/lib/                   # auth, Supabase, contexto de empresa, autorização admin
src/components/ui/         # componentes visuais compartilhados (identidade ADSCOM)
src/components/marketing/  # seções da página comercial /
src/assets/brand/          # logo oficial ADSCOM
public/og/                 # imagem de compartilhamento da página comercial
src/proxy.ts               # renovação de sessão nas áreas autenticadas
supabase/migrations/       # fundação SQL versionada
supabase/tests/            # pgTAP
scripts/                   # testes HTTP/RLS, dashboard e administração
tests/                    # testes unitários Node
docs/                     # decisões, operação, validações e limites
```

`.next`, `node_modules`, tipos gerados e estado temporário Supabase são ignorados. O projeto usa `next build`/`next start`, sem dependência de serviços exclusivos da Vercel. Hostinger é o destino planejado; plano, runtime e implantação ainda precisam de validação.

## Documentação

- [Arquitetura](docs/arquitetura.md) e [plano do MVP](docs/plano-mvp.md).
- [Autenticação](docs/autenticacao.md), [dashboard](docs/dashboard.md) e [administração](docs/administracao.md).
- [Supabase, migrations e RLS](docs/supabase.md).
- [Identidade visual, página comercial e componentes compartilhados](docs/identidade-visual.md).
- [Consolidação, testes, Git e dívidas técnicas](docs/consolidacao.md).
- [Histórico de validações](docs/historico-validacoes.md) e [instruções para agentes](AGENTS.md).

## Problemas conhecidos no Windows (Supabase local)

- **`supabase start` falha com "bind: An attempt was made to access a socket in a way forbidden by its access permissions".** O Windows reservou uma faixa dinâmica de portas que inclui 54321 a 54329. Confirme com `netsh interface ipv4 show excludedportrange protocol=tcp`. Correção, com o Docker Desktop fechado e num PowerShell como Administrador: `net stop winnat`, `netsh int ipv4 add excludedportrange protocol=tcp startport=54321 numberofports=9` e `net start winnat`. A reserva persiste após reiniciar. Depois: `npm run db:start`. Os dados do banco ficam no volume do Docker; nunca use `db:reset` para resolver isso.
- **Contêineres "healthy" mas a porta 54322 recusa conexão.** Os contêineres subiram sem publicar portas. Faça `npm run db:stop` e `npm run db:start` (não é reset).
- **`/p/{código}` responde 503.** É a resposta neutra de qualquer falha do resolvedor. Rode `node scripts/diagnose-resolver-connection.mjs`: ele tenta a mesma conexão do servidor e imprime só o destino e o código do erro, nunca a senha.
- **PowerShell bloqueia o `npm`** ("a execução de scripts foi desabilitada"): use `npm.cmd` no lugar de `npm`, ou `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass` na janela atual.

## Uso e licença

O repositório é público para leitura, mas **todos os direitos são reservados** (veja [LICENSE](LICENSE)). Regras sobre o que nunca deve ser commitado: [docs/repositorio-publico.md](docs/repositorio-publico.md).

