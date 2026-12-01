# Repositório público: regras de uso

Data: 01/12/2026. O repositório é público por decisão do dono do projeto. Qualquer pessoa pode ler o código e o histórico, então valem estas regras.

## Nunca entra no repositório (nem no histórico)
- Credenciais de qualquer tipo: senhas, chaves de API, tokens, strings de conexão com senha real, chave privada, chaveiro do Pix, certificados. Os valores de ambiente ficam em `.env.local` (ignorado pelo git) e nas variáveis da hospedagem; o `.env.example` só leva nomes e exemplos falsos.
- Dados de clientes reais: nomes, e-mails, telefones, endereços, chaves Pix, redes Wi-Fi, imagens de clientes. Testes e demonstrações usam sempre dados fictícios (domínios `example.test`, `exemplo.invalid`).
- Informação comercial confidencial: contratos, margens, custos, negociações, lista de clientes, estratégia de preços ainda não divulgada.
- Detalhes operacionais que facilitam um ataque: senhas de papéis do banco, endereços internos, e-mails de administradores reais.

## O que já está público e é aceito
Arquitetura, contratos técnicos e plano de lançamento (`docs/`), política de preços da Loja (`src/lib/nfc/store/pricing.ts`) e a estrutura dos produtos. O histórico foi conferido em 01/12/2026 (50 commits): sem credenciais reais; só valores de teste e senhas do banco **local**.

## Onde guardar o que não pode ser público
Em um local privado fora do repositório (por exemplo, outro repositório privado ou uma pasta local). Se um segredo for commitado por engano: **trocar o segredo na hora** (apagar o arquivo não adianta, o histórico continua público) e só depois limpar o histórico, se necessário.

## Salvaguardas ativas
- `LICENSE` de uso restrito: o código é visível, mas ninguém tem licença para copiá-lo ou reutilizá-lo.
- CI a cada push (`.github/workflows/ci.yml`).
- Recomendado no GitHub: **Secret scanning** e **Push protection** (Settings, Code security), que bloqueiam o push de segredos conhecidos.
- Recomendado: usar o e-mail `noreply` do GitHub nos commits, para não expor o e-mail pessoal.
