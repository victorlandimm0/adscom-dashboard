-- V1 NFC, identidade do menu, incremento M1.5 (docs/nfc-identidade-schema.md, secao 11): bucket PRIVADO das
-- imagens-mestre ja processadas, com leitura isolada por empresa.
-- GRAVACAO FECHADA para todos os papeis da aplicacao (authenticated, anon): o navegador nunca grava aqui, porque
-- qualquer gravacao com o JWT do usuario poderia contornar o processamento obrigatorio no servidor. A identidade de
-- gravacao do servidor e uma decisao PENDENTE (secao 11); ate la, nenhuma policy de INSERT/UPDATE/DELETE existe.
-- Tamanho maximo do arquivo PENDENTE de homologacao (file_size_limit nulo); tipos limitados ao conjunto do validador.
-- Sem bucket publico, entrega publica ou resolvedor (fora do M1.5).
begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('nfc-identity-masters', 'nfc-identity-masters', false, null, array['image/webp', 'image/png', 'image/jpeg']);

-- Leitura (pre-visualizacao autenticada futura): CLIENTE vinculado a empresa do PRIMEIRO segmento do caminho, ou ADMIN.
-- Caminho obrigatorio {organization_id}/{asset_id}/{arquivo}; fora do padrao, ninguem da aplicacao le.
-- Comparacao como texto (sem cast que possa falhar em nomes arbitrarios).
create policy nfc_identity_masters_select_member_or_admin on storage.objects for select to authenticated
  using (
    bucket_id = 'nfc-identity-masters'
    and name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_][A-Za-z0-9_.-]*$'
    and (
      exists (select 1 from public.user_global_roles where role = 'ADMIN_ADSCOM')
      or exists (select 1 from public.organization_members m
        where m.user_id = (select auth.uid()) and m.organization_id::text = split_part(storage.objects.name, '/', 1))
    )
  );

commit;
