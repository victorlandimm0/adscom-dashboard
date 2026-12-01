# Lançamento da V1 NFC: plano de execução

Data: 30/11/2026. Estado: **plano; nada foi executado**. Para escrevê-lo só houve leitura no Supabase de produção (lista de projetos); a leitura das migrations remotas expirou.
Responsável técnico: Claude (desde 30/11/2026). Decisões de negócio e gastos: dono do projeto.

## 1. Decisão técnica

A V1 não vai direto para o único projeto Supabase de produção. O caminho é **ensaio completo em um projeto descartável** e, só depois dele aprovado, a mesma sequência em produção. Motivo: são 21 migrations pendentes que criam papéis do banco, um bucket do Storage, políticas em `storage.objects` e funções `SECURITY DEFINER`. Migrations não têm volta; o único recuo real é restaurar backup.

Regra de ouro: **nenhuma placa física é gravada antes de o domínio definitivo existir e de a produção estar verificada.** A URL gravada na placa é permanente.

## 2. O que se sabe e o que não foi verificado

- **Local:** 25 migrations, todas aplicadas; `test:db` com 1907 asserções e a suíte HTTP passam (30/11/2026).
- **Remoto (registro de 10/11, não reverificado):** somente as 4 primeiras (`20260926000100`, `20261001000100`, `20261003000100`, `20261005000100`). Pendentes: as 21 de `20261109000100` a `20261125000100`.
- **Não reverificado em 30/11/2026:** a leitura do remoto falhou duas vezes por tempo esgotado e o projeto respondeu como **hibernado**. Isso sugere plano gratuito, em que o projeto pausa por inatividade. Um projeto que pausa não pode servir placas físicas: **a produção precisa de plano pago, sem pausa e com backups**. Confirmar o plano antes de qualquer passo.
- **Rate limiting:** a camada da aplicação foi implementada em 01/12/2026 (`docs/limitacao-de-taxa.md`); **falta criar as regras da borda** na hospedagem.

## 3. Decisões do dono que bloqueiam

1. **Domínio das placas** (definitivo, vai gravado no hardware).
2. **Hospedagem e custo.** Recomendação: Vercel para o Next.js, Supabase em plano pago.
3. **Projeto descartável para o ensaio** e o custo aceito.
4. **Pix no lançamento.** Recomendação: **não incluir**. Sem `NFC_PIX_KEYRING` o Pix some da interface; a custódia, a rotação e a recuperação da chave ainda não foram definidas.
5. **Modelos das placas** (nome, material, medidas, imagens): bloqueiam a Loja, não a V1 do NFC.

## 4. Pré-requisitos por camada

### 4.1 Supabase
- Mesma região (`sa-east-1`) e PostgreSQL 17.
- Storage ativo no remoto (o `[storage]` do `config.toml` vale só para o local). A migration `20261120000200` cria o bucket de identidade e a `20261120000400` fixa WebP e o limite de 5 MB.
- As migrations criam os papéis `nfc_configuration_owner`, `nfc_lifecycle_owner`, `nfc_resolver_owner`, `nfc_resolver_executor` (login, limite de 5 conexões), `nfc_menu_owner`, `nfc_identity_storage_owner`, `nfc_pix_owner` e `nfc_wifi_owner`. **O executor nasce sem senha**: um humano define a senha por operação privilegiada.
- Dois usuários de Auth técnicos, **sem vínculo e sem papel global**: gravador e leitora das imagens. Criados por humano autorizado.
- Primeiro `ADMIN_ADSCOM`: operação privilegiada separada, só após identificar o usuário correto.
- `nfc_private.public_hosts` nasce **vazia**: inserir o domínio real depois do DNS; sem isso, destinos que apontam para o próprio ADSCOM ficam indisponíveis.

### 4.2 Variáveis de ambiente na hospedagem

| Variável | Observação |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | do projeto de destino |
| `NFC_PENDING_COOKIE_SECRET` | 32 bytes aleatórios em Base64URL; gerar com `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` |
| `NFC_RESOLVER_DATABASE_URL` | papel `nfc_resolver_executor` pelo pooler em modo transação, `sslmode=verify-full` com `sslrootcert`; confirmar no ensaio o formato do usuário no pooler |
| `NFC_IDENTITY_WRITER_EMAIL`, `NFC_IDENTITY_WRITER_PASSWORD` | usuário técnico gravador |
| `NFC_IDENTITY_READER_EMAIL`, `NFC_IDENTITY_READER_PASSWORD` | usuário técnico leitor |
| `ADSCOM_WHATSAPP_NUMBER`, `ADSCOM_SITE_URL` | página comercial; `ADSCOM_SITE_URL` sem caminho |
| `NFC_TRUST_FORWARDED_FOR`, `NFC_TRUSTED_PROXY_HOPS` | `1` e `1` na Vercel; ver [limitação de taxa](limitacao-de-taxa.md) |
| `NFC_PIX_KEYRING` | **deixar vazio** no lançamento (decisão 4) |

Nenhum valor é versionado nem registrado em log.

### 4.3 Segurança e operação
- **Rate limiting da borda** (`/p/*`, login, Pix e Wi-Fi) no firewall da hospedagem, com os valores de `docs/limitacao-de-taxa.md`; a camada da aplicação já existe.
- **Backups:** plano com backup diário e, de preferência, recuperação pontual. Tirar um backup lógico imediatamente antes das migrations.
- **Conexões:** o papel do resolvedor tem limite de 5. Validar sob carga no ensaio (o teste local mediu 30 requisições simultâneas) e dimensionar o pool por instância.
- **TLS:** `verify-full` com o certificado raiz do Supabase; conferir a validade e o caminho do arquivo na hospedagem.
- **Cabeçalhos de segurança:** já aplicados pelo `next.config.ts` (ver `docs/dashboard.md`); conferir na implantação que o painel e o login devolvem `X-Frame-Options: DENY` e que a prévia do editor continua abrindo no iframe.
- **Monitoramento mínimo:** alerta de indisponibilidade da página de resolução (`/p/{código}`) e de erros 503 do resolvedor.

## 5. Fase A: ensaio (projeto descartável)

1. Criar o projeto de ensaio (mesma região e versão) e habilitar o Storage.
2. `npm run supabase -- link --project-ref <ref-do-ensaio>`; conferir nome, região e versão.
3. `npm run supabase -- migration list --linked`: deve mostrar o histórico vazio ou as 4 primeiras.
4. `npm run supabase -- db push --dry-run` e revisar a lista (21 pendentes se partir das 4 primeiras).
5. `npm run supabase -- db push`.
6. Privilegiado, uma vez: senha do executor, usuários gravador e leitora, primeiro administrador, `public_hosts`.
7. Implantação de prévia na hospedagem, apontando para o ensaio, com as variáveis da seção 4.2.
8. Verificação (seção 7): primeiro o roteiro automático, `npm run smoke:public -- https://<endereço-do-ensaio> --plate <código> --probe-limits`, e depois a conferência manual com uma placa NFC real de teste.
9. Medir latência do resolvedor pelo pooler e o comportamento do limite de conexões.
10. Registrar tudo em `docs/historico-validacoes.md` e destruir o projeto de ensaio.

## 6. Fase B: produção

Só depois de a Fase A passar e de o dono autorizar **especificamente** cada operação remota.

1. Confirmar o plano pago e o backup lógico recém-tirado.
2. `link` para o projeto de produção; `migration list --linked`: se aparecerem migrations ou tabelas inesperadas, **parar e reconciliar**, sem `repair` nem `reset`.
3. `db push --dry-run`, revisão, `db push`.
4. Operações privilegiadas da seção 4.1.
5. Implantação de produção com o domínio definitivo e as variáveis.
6. Verificação completa (seção 7) **antes** de gravar qualquer placa: `npm run smoke:public -- https://<domínio>` (sem `--probe-limits` em produção) e a conferência manual.
7. Gravar a primeira placa real e repetir a verificação com ela.

**Recuo:** se algo falhar antes de existir dado de cliente, restaurar o backup e repetir. Depois do primeiro cliente real, as correções seguem por migration nova, nunca por edição de migration aplicada.

## 7. Checklist de verificação

O que dá para automatizar roda com `npm run smoke:public -- https://<endereço> [--plate <código>] [--probe-limits]` (`scripts/smoke-public.mjs`): somente leitura, sem login. Confere os cabeçalhos de segurança da página comercial e do login, o redirecionamento do painel, o 404 neutro e igual para código inexistente e malformado (sem enumeração), a recusa de imagem e de POST de placa inexistente e, com `--plate`, a página real, a CSP, a ausência de cookies e as imagens. `--probe-limits` faz uma rajada para provar o 429: **só em ensaio**. Sai com código 0 se tudo passou. O restante da lista abaixo continua manual.

- `/p/{código}` responde 200 com a publicação vigente, cabeçalhos e CSP corretos, e 404 neutro para código inexistente.
- Troca de destino, bloqueio e desbloqueio têm efeito imediato.
- Foto de perfil e capa carregam e são revogadas na hora com republicação, bloqueio ou desativação.
- Login do cliente, seleção de empresa e isolamento entre empresas (cliente B não vê dados do A).
- Cabeçalhos: `/login` e `/app` com `X-Frame-Options: DENY`; `/p/{código}` com a CSP própria; prévia do editor visível no iframe.
- Editor de menus: salvar, pré-visualizar, publicar e republicar.
- Página comercial: link de WhatsApp, imagem de compartilhamento e URL canônica.
- Placa NFC real em Android e iPhone, e o QR Code equivalente.
- Marca e botão "Avaliar no Google" conforme as diretrizes do Google (pendência registrada no `AGENTS.md`).

## 8. Riscos abertos

| Risco | Mitigação |
|---|---|
| Projeto pausado por inatividade | plano pago antes do lançamento |
| Migration falha no meio no remoto | ensaio idêntico antes; backup lógico imediato |
| Domínio errado gravado em placas | nenhuma placa antes do domínio definitivo |
| Limite de 5 conexões do resolvedor sob pico | medir no ensaio; ajustar o pool; aumentar o limite por migration |
| Sem regras de limite na borda | criar as regras do firewall antes do lançamento (a camada da aplicação já protege o banco) |
| Custódia da chave Pix indefinida | Pix fora da V1 |
