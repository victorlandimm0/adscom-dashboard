# Limite de taxa das rotas públicas do NFC

Data: 01/12/2026. Estado: **implementado no código e coberto por testes unitários**; a regra da borda (seção 3) ainda precisa ser criada na hospedagem. A suíte HTTP com Supabase local não foi rodada depois desta mudança.

Fecha a pendência de `docs/nfc-arquitetura.md` ("valores e armazenamento do limitador pendentes") para a V1.

## 1. Decisão

Duas camadas, cada uma com um papel:

| Camada | Onde | Papel |
|---|---|---|
| **Borda (autoritativa)** | firewall da hospedagem | contador global por IP, que vale entre todas as instâncias. O IP fica na plataforma, e nada é gravado pela aplicação |
| **Aplicação (defesa em profundidade)** | em memória, por processo | protege o banco antes de qualquer consulta; barra rajadas por placa, varredura de códigos e clientes que inundam |

Um contador em memória não é global quando há mais de um processo, como já registrava a arquitetura. Por isso a camada da aplicação **complementa** a borda e não a substitui.

## 2. O que a aplicação faz (`src/lib/nfc/public-rate-limit.ts`)

Rotas cobertas: `GET` e `HEAD` de `/p/{código}` e de `/p/{código}/imagem/{arquivo}`. Os `POST` de Pix e Wi-Fi têm limitadores próprios (mais apertados), que usam o mesmo critério de endereço do cliente.

Ordem de checagem, **antes** de qualquer consulta ao banco: varredura, cliente, placa, global. O mais específico responde primeiro, para um cliente que inunda não gastar as fichas globais e derrubar os demais.

| Limite | Página | Imagem | Para quê |
|---|---|---|---|
| Por cliente | rajada de 120, +4/s | rajada de 240, +8/s | um cliente automatizado |
| Por placa | rajada de 120, +6/s | rajada de 360, +20/s | placa muito martelada |
| Global (por processo) | rajada de 400, +60/s | rajada de 800, +120/s | proteger o banco (papel do resolvedor com `CONNECTION LIMIT 5`; a página faz até 3 consultas) |
| Varredura | mais de 20 códigos **distintos** inexistentes em 10 min bloqueiam o cliente até a janela acabar | | enumeração de códigos |

Resposta ao exceder: **429 neutro**, com `Retry-After`, sem cache e sem cookies. Não revela qual limite foi atingido; nas imagens, sem corpo.

### Cuidados de desenho
- **Mesmo IP, muitos clientes.** Visitantes de um estabelecimento chegam pelo Wi-Fi do local, todos com o mesmo IP. Por isso o limite por cliente é folgado, e a varredura conta **códigos distintos inexistentes**, não requisições. Repetir o mesmo código morto (uma placa desativada no balcão) não conta. Teste: 100 clientes numa hora de pico pelo mesmo IP, com 2 imagens cada, passam sem 429.
- **Sem IP persistido.** O endereço só existe como chave em memória, com tamanho máximo (10 mil clientes, 5 mil na varredura) e descartado ao reiniciar. IPv6 é agrupado por /64.
- **Cabeçalho encaminhado só com proxy confiável.** O endereço do cliente é lido de `X-Forwarded-For` **somente** com `NFC_TRUST_FORWARDED_FOR=1`. Sem isso, o limite por cliente e a varredura ficam **desligados** (nunca um balde único para todos), e valem o limite por placa e o global. `NFC_TRUSTED_PROXY_HOPS` (padrão 1) diz quantos proxies confiáveis existem: usa-se a entrada na posição correspondente a partir do **fim**, nunca a primeira, que o cliente consegue forjar.

## 3. O que configurar na hospedagem (antes do lançamento)

Valores iniciais, a ajustar com dados reais. Na Vercel, o recurso é o Firewall, com regras de limite de taxa.

| Rota | Limite por IP | Observação |
|---|---|---|
| `/p/*` | 600 requisições por minuto | alto de propósito: Wi-Fi compartilhado de estabelecimento. O freio fino contra varredura é o da aplicação |
| `/login` | 20 por minuto | o Supabase Auth também limita tentativas de entrada por IP |
| `/p/*/pix` e `/p/*/wifi` (`POST`) | 30 por minuto | além do limitador próprio desses endpoints |

E duas variáveis de ambiente, só em hospedagem que **sobrescreve** `X-Forwarded-For` com o IP real (a Vercel faz isso): `NFC_TRUST_FORWARDED_FOR=1` e, se houver mais de um proxy confiável na frente, `NFC_TRUSTED_PROXY_HOPS`. Se a variável for esquecida, a proteção cai para placa e global; nada quebra.

## 4. Limites conhecidos e próximos passos

- Os `POST` de Pix e Wi-Fi usam o mesmo critério de endereço (`clientAddress`) desde 01/12/2026. Antes, usavam a **primeira** entrada de `X-Forwarded-For`, que o cliente forja, e, na falta dela, um balde `"direto"` dividido por todos os visitantes. Agora, sem `NFC_TRUST_FORWARDED_FOR=1` não há limite por cliente (valem placa e global), e a ordem passou a ser cliente, placa, global. Cobertura em `tests/nfc-public-endpoints-limits.test.mjs`.
- Em ambiente serverless, cada instância tem seus contadores; vale medir no ensaio de lançamento (`docs/lancamento-v1.md`).
- Ainda não há alerta automático de 429 ou 503; entra no monitoramento mínimo do lançamento.

## 5. Como testar

- Unitário: `node --test tests/nfc-public-rate-limit.test.mjs`.
- Manual local: com `NFC_TRUST_FORWARDED_FOR=1`, enviar rajadas a `/p/{código}` com `X-Forwarded-For` distintos e conferir o 429 e o `Retry-After`; pedir muitos códigos aleatórios do mesmo endereço e conferir o bloqueio por varredura depois de 20.
