-- SOMENTE LOCAL. Identidade do menu, M1.7: limites do bucket das mestres e vinculo entre a descricao declarada pelo
-- gravador e o conteudo REALMENTE armazenado (eTag = MD5 e size calculados pelo Storage). Objetos simulados por metadados.
begin isolation level serializable;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id) values ('1a000000-0000-4000-8000-000000000001'), ('1a000000-0000-4000-8000-000000000002');
insert into public.organizations(id,name) values ('2a000000-0000-4000-8000-000000000001','TESTE M17 A');
insert into public.organization_members(organization_id,user_id) values ('2a000000-0000-4000-8000-000000000001','1a000000-0000-4000-8000-000000000002');
insert into nfc_private.identity_storage_writers(user_id) values ('1a000000-0000-4000-8000-000000000001');

-- md5 de teste fixo; cada objeto varia UM ponto do vinculo.
create temporary table m17(asset text, etag text, size int, declared jsonb) on commit drop;
insert into m17 values
  ('5a000000-0000-4000-8000-000000000001','"0123456789abcdef0123456789abcdef"',2048,'{"md5":"0123456789abcdef0123456789abcdef","bytes":2048}'),
  ('5a000000-0000-4000-8000-000000000002','"ffffffffffffffffffffffffffffffff"',2048,'{"md5":"0123456789abcdef0123456789abcdef","bytes":2048}'),
  ('5a000000-0000-4000-8000-000000000003','"0123456789abcdef0123456789abcdef"',2049,'{"md5":"0123456789abcdef0123456789abcdef","bytes":2048}'),
  ('5a000000-0000-4000-8000-000000000004','"0123456789abcdef0123456789abcdef"',2048,'{"bytes":2048}'),
  ('5a000000-0000-4000-8000-000000000005','"0123456789abcdef0123456789abcdef-2"',2048,'{"md5":"0123456789abcdef0123456789abcdef","bytes":2048}'),
  ('5a000000-0000-4000-8000-000000000006','"0123456789ABCDEF0123456789ABCDEF"',2048,'{"md5":"0123456789ABCDEF0123456789ABCDEF","bytes":2048}'),
  ('5a000000-0000-4000-8000-000000000007','"0123456789abcdef0123456789abcdef"',2048,'{"md5":"0123456789abcdef0123456789abcdef","bytes":"2048"}'),
  ('5a000000-0000-4000-8000-000000000008',null,2048,'{"md5":"0123456789abcdef0123456789abcdef","bytes":2048}');
insert into storage.objects(bucket_id, name, owner_id, metadata, user_metadata)
select 'nfc-identity-masters', '2a000000-0000-4000-8000-000000000001/'||asset||'/master.webp', '1a000000-0000-4000-8000-000000000001',
  jsonb_strip_nulls(jsonb_build_object('mimetype','image/webp','size',size,'eTag',etag)),
  jsonb_build_object('sha256',repeat('a',64),'width',800,'height',600) || declared
from m17;

-- ===== Bucket: saida processada =====
select is((select (public, file_size_limit, allowed_mime_types)::text from storage.buckets where id='nfc-identity-masters'),
  '(f,5242880,{image/webp})','Bucket privado; teto de 5 MiB para a mestre processada; somente WebP (formato de saida adotado)');

-- ===== Registro: vinculo declarado x armazenado =====
set local request.jwt.claims = '{"sub":"1a000000-0000-4000-8000-000000000002","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_register_identity_asset('2a000000-0000-4000-8000-000000000001','5a000000-0000-4000-8000-000000000001'))->>'outcome',
  'COMMITTED','md5 e bytes declarados iguais ao eTag e ao tamanho do Storage: registra');
select throws_ok(format($$select public.nfc_register_identity_asset('2a000000-0000-4000-8000-000000000001',%L)$$, a),'22023',null,d)
  from (values
    ('5a000000-0000-4000-8000-000000000002','md5 declarado diferente do eTag do Storage recusado'),
    ('5a000000-0000-4000-8000-000000000003','bytes declarados diferentes do tamanho do Storage recusados'),
    ('5a000000-0000-4000-8000-000000000004','sem md5 declarado recusado'),
    ('5a000000-0000-4000-8000-000000000005','eTag de envio em partes (nao e MD5 do conteudo) recusado'),
    ('5a000000-0000-4000-8000-000000000006','md5 fora da forma canonica (maiusculas) recusado'),
    ('5a000000-0000-4000-8000-000000000007','bytes declarados como texto recusados'),
    ('5a000000-0000-4000-8000-000000000008','objeto sem eTag recusado')
  ) t(a,d);
reset role;
select is((select count(*)::int from public.nfc_identity_assets where organization_id='2a000000-0000-4000-8000-000000000001'),1,
  'Somente o objeto com vinculo integro virou ativo');

-- ===== Menor privilegio do M1.6 preservado =====
select ok((select prosecdef and pg_get_userbyid(proowner)='nfc_identity_storage_owner' and proconfig @> array['search_path=""']
  from pg_proc where oid='nfc_private.register_identity_asset(uuid,uuid)'::regprocedure),'Registro continua DEFINER do dono do Storage, search_path fixo');
select ok(not has_function_privilege('anon','public.nfc_register_identity_asset(uuid,uuid)','EXECUTE')
  and not has_function_privilege('service_role','public.nfc_register_identity_asset(uuid,uuid)','EXECUTE'),'Wrapper continua so de authenticated');
select is((select string_agg(privilege_type, ',' order by privilege_type) from information_schema.column_privileges
  where grantee='nfc_identity_storage_owner' and table_schema='storage' and table_name='objects' and privilege_type='UPDATE'),'UPDATE',
  'Dono do Storage continua alterando so uma coluna (last_accessed_at)');

select * from finish();
rollback;
