-- SOMENTE LOCAL. Identidade do menu, M1.5: bucket PRIVADO das imagens-mestre e isolamento por empresa.
-- Gravacao FECHADA para todos os papeis da aplicacao ate a decisao da identidade de gravacao do servidor
-- (docs/nfc-identidade-schema.md, secao 11). Sem entrega publica e sem resolvedor.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
create temp table existing_storage_objects on commit drop as select * from storage.objects where bucket_id='nfc-identity-masters';
create temp table existing_admin_objects on commit drop as select name from existing_storage_objects
where name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_][A-Za-z0-9_.-]*$';
grant select on existing_admin_objects to authenticated;

insert into auth.users(id) values ('1f000000-0000-4000-8000-000000000001'), ('1f000000-0000-4000-8000-000000000002'),
  ('1f000000-0000-4000-8000-000000000003'), ('1f000000-0000-4000-8000-000000000004');
insert into public.organizations(id,name) values
('2f000000-0000-4000-8000-000000000001','TESTE STORAGE A'), ('2f000000-0000-4000-8000-000000000002','TESTE STORAGE B');
insert into public.organization_members(organization_id,user_id) values
('2f000000-0000-4000-8000-000000000001','1f000000-0000-4000-8000-000000000001'),
('2f000000-0000-4000-8000-000000000002','1f000000-0000-4000-8000-000000000002');
insert into public.user_global_roles(user_id,role) values ('1f000000-0000-4000-8000-000000000003','ADMIN_ADSCOM');
-- Objetos de teste (somente metadados) inseridos pelo proprietario: um por empresa e um fora do padrao de caminho.
insert into storage.objects(bucket_id, name) values
('nfc-identity-masters','2f000000-0000-4000-8000-000000000001/5f000000-0000-4000-8000-000000000001/master.webp'),
('nfc-identity-masters','2f000000-0000-4000-8000-000000000002/5f000000-0000-4000-8000-000000000002/master.webp'),
('nfc-identity-masters','2f000000-0000-4000-8000-000000000001/fora-do-padrao.webp');

-- ===== Bucket =====
-- M1.7 adotou teto de 5 MiB para a mestre processada e somente WebP (018); aqui so a privacidade do bucket.
select is((select public::text from storage.buckets where id='nfc-identity-masters'),'false','Bucket privado');
select is((select count(*)::int from storage.buckets where id like 'nfc-%' and public),0,'Nenhum bucket NFC publico (entrega publica fora do M1.5)');
select is((select count(*)::int from storage.buckets where id like 'nfc-%'),1,'Somente o bucket das mestres');
select ok((select relrowsecurity from pg_class where oid='storage.objects'::regclass),'RLS ativa em storage.objects');
-- M1.6 acrescentou as policies do gravador (017); aqui: a leitura de membro/ADMIN continua a unica para quem nao e
-- gravador, e authenticated nunca tem UPDATE (sem upsert/move).
select is((select string_agg(policyname||':'||cmd, ',' order by policyname) from pg_policies
  where schemaname='storage' and tablename='objects' and policyname like 'nfc_identity%' and policyname not like '%writer%' and policyname not like '%reader%'
    and 'authenticated' = any(roles)),
  'nfc_identity_masters_select_member_or_admin:SELECT','Policy de membro/ADMIN do bucket: somente leitura');
select ok(not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname like 'nfc_identity%'
  and cmd in ('UPDATE','ALL') and 'authenticated' = any(roles)),'Nenhum UPDATE de authenticated no bucket das mestres');

-- ===== CLIENTE A: le so a propria empresa, no padrao {empresa}/{ativo}/arquivo; nao grava =====
set local request.jwt.claims = '{"sub":"1f000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select is((select string_agg(name, ',' order by name) from storage.objects where bucket_id='nfc-identity-masters'),
  '2f000000-0000-4000-8000-000000000001/5f000000-0000-4000-8000-000000000001/master.webp','CLIENTE A le somente a mestre da propria empresa no padrao');
select throws_ok($$insert into storage.objects(bucket_id, name) values ('nfc-identity-masters','2f000000-0000-4000-8000-000000000001/5f000000-0000-4000-8000-000000000009/master.webp')$$,
  '42501',null,'CLIENTE A NAO grava no proprio prefixo (gravacao fechada; processamento obrigatorio)');
select throws_ok($$insert into storage.objects(bucket_id, name) values ('nfc-identity-masters','2f000000-0000-4000-8000-000000000002/x/master.webp')$$,
  '42501',null,'CLIENTE A NAO grava no prefixo da empresa B');
update storage.objects set name = name || '.x' where bucket_id='nfc-identity-masters';
select is((select count(*)::int from storage.objects where bucket_id='nfc-identity-masters' and name like '%.x'),0,'CLIENTE A nao renomeia/altera objetos');
select throws_ok($$delete from storage.objects where bucket_id='nfc-identity-masters'$$,null,null,
  'CLIENTE A nao apaga objetos (sem policy de DELETE; a plataforma tambem recusa DELETE direto)');
reset role;
select is((select count(*)::bigint from storage.objects where bucket_id='nfc-identity-masters'),
  (select 3+count(*) from existing_storage_objects),'Nada foi apagado: fixture e preexistentes');
select ok(not exists(select 1 from existing_storage_objects b left join storage.objects s on s.id=b.id
  where to_jsonb(s) is distinct from to_jsonb(b)), 'Objetos preexistentes integralmente preservados');

-- ===== CLIENTE B, ADMIN, sem vinculo e anonimo =====
set local request.jwt.claims = '{"sub":"1f000000-0000-4000-8000-000000000002","role":"authenticated"}';
set local role authenticated;
select is((select string_agg(name, ',' order by name) from storage.objects where bucket_id='nfc-identity-masters'),
  '2f000000-0000-4000-8000-000000000002/5f000000-0000-4000-8000-000000000002/master.webp','CLIENTE B le somente a propria empresa');
reset role;
set local request.jwt.claims = '{"sub":"1f000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((select count(*)::bigint from storage.objects where bucket_id='nfc-identity-masters'),
  (select 2+count(*) from existing_admin_objects),'ADMIN le exatamente mestres da fixture e preexistentes no padrao');
select throws_ok($$insert into storage.objects(bucket_id, name) values ('nfc-identity-masters','2f000000-0000-4000-8000-000000000001/5f000000-0000-4000-8000-000000000008/master.webp')$$,
  '42501',null,'ADMIN tambem NAO grava diretamente');
reset role;
set local request.jwt.claims = '{"sub":"1f000000-0000-4000-8000-000000000004","role":"authenticated"}';
set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id='nfc-identity-masters'),0,'Sem vinculo nao le nada');
reset role;
set local role anon;
select is((select count(*)::int from storage.objects where bucket_id='nfc-identity-masters'),0,'Anonimo nao le nada');
select throws_ok($$insert into storage.objects(bucket_id, name) values ('nfc-identity-masters','2f000000-0000-4000-8000-000000000001/a/master.webp')$$,
  '42501',null,'Anonimo nao grava');
reset role;

-- ===== Registro de ativos continua fechado (M1): nenhum papel de aplicacao insere =====
select ok(not has_any_column_privilege(r,'public.nfc_identity_assets','INSERT'),r||' sem INSERT em nfc_identity_assets')
  from unnest(array['authenticated','anon','service_role','nfc_menu_owner','nfc_resolver_executor']) r;

select * from finish();
rollback;
