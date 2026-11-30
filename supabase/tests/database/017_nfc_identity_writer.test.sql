-- SOMENTE LOCAL. Identidade do menu, M1.6: gravador tecnico restrito (Auth, sem vinculo), travas contra elevacao,
-- policies minimas do bucket das mestres, registro do ativo com revalidacao e candidatos a orfaos (24 h).
-- M1.7: fixtures declaram md5/bytes iguais ao eTag/size do Storage (vinculo exigido pelo registro).
-- Objetos simulados por metadados (o proprietario insere em storage.objects); exclusao real e concorrencia no teste HTTP.
begin isolation level serializable;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- 1 gravador, 2 CLIENTE A, 3 CLIENTE B, 4 ADMIN, 5 candidato a gravador ja vinculado, 6 sem vinculo.
insert into auth.users(id) values ('19000000-0000-4000-8000-000000000001'), ('19000000-0000-4000-8000-000000000002'),
  ('19000000-0000-4000-8000-000000000003'), ('19000000-0000-4000-8000-000000000004'), ('19000000-0000-4000-8000-000000000005'),
  ('19000000-0000-4000-8000-000000000006');
insert into public.organizations(id,name) values
('29000000-0000-4000-8000-000000000001','TESTE GRAVADOR A'), ('29000000-0000-4000-8000-000000000002','TESTE GRAVADOR B');
insert into public.organization_members(organization_id,user_id) values
('29000000-0000-4000-8000-000000000001','19000000-0000-4000-8000-000000000002'),
('29000000-0000-4000-8000-000000000002','19000000-0000-4000-8000-000000000003'),
('29000000-0000-4000-8000-000000000001','19000000-0000-4000-8000-000000000005');
insert into public.user_global_roles(user_id,role) values ('19000000-0000-4000-8000-000000000004','ADMIN_ADSCOM');
insert into nfc_private.identity_storage_writers(user_id) values ('19000000-0000-4000-8000-000000000001');

-- Objetos: GA (gravador, empresa A), GB (gravador, empresa B), CA (gravado por CLIENTE - simulacao de contorno),
-- GV (gravador, antigo: candidato a orfao), GN (gravador, recente), GP (gravador, PNG).
insert into storage.objects(bucket_id, name, owner_id, metadata, user_metadata, created_at) values
('nfc-identity-masters','29000000-0000-4000-8000-000000000001/59000000-0000-4000-8000-000000000001/master.webp','19000000-0000-4000-8000-000000000001',
  '{"mimetype":"image/webp","size":1234,"eTag":"\"0123456789abcdef0123456789abcdef\""}',('{"sha256":"'||repeat('a',64)||'","width":640,"height":480,"md5":"0123456789abcdef0123456789abcdef","bytes":1234}')::jsonb, now()),
('nfc-identity-masters','29000000-0000-4000-8000-000000000002/59000000-0000-4000-8000-000000000002/master.webp','19000000-0000-4000-8000-000000000001',
  '{"mimetype":"image/webp","size":999,"eTag":"\"0123456789abcdef0123456789abcdef\""}',('{"sha256":"'||repeat('b',64)||'","width":100,"height":100,"md5":"0123456789abcdef0123456789abcdef","bytes":999}')::jsonb, now()),
('nfc-identity-masters','29000000-0000-4000-8000-000000000001/59000000-0000-4000-8000-000000000003/master.webp','19000000-0000-4000-8000-000000000002',
  '{"mimetype":"image/webp","size":50,"eTag":"\"0123456789abcdef0123456789abcdef\""}',('{"sha256":"'||repeat('c',64)||'","width":10,"height":10,"md5":"0123456789abcdef0123456789abcdef","bytes":50}')::jsonb, now()),
('nfc-identity-masters','29000000-0000-4000-8000-000000000001/59000000-0000-4000-8000-000000000004/master.webp','19000000-0000-4000-8000-000000000001',
  '{"mimetype":"image/webp","size":10,"eTag":"\"0123456789abcdef0123456789abcdef\""}',('{"sha256":"'||repeat('d',64)||'","width":10,"height":10,"md5":"0123456789abcdef0123456789abcdef","bytes":10}')::jsonb, now() - interval '25 hours'),
('nfc-identity-masters','29000000-0000-4000-8000-000000000001/59000000-0000-4000-8000-000000000005/master.webp','19000000-0000-4000-8000-000000000001',
  '{"mimetype":"image/webp","size":10,"eTag":"\"0123456789abcdef0123456789abcdef\""}',('{"sha256":"'||repeat('e',64)||'","width":10,"height":10,"md5":"0123456789abcdef0123456789abcdef","bytes":10}')::jsonb, now() - interval '23 hours'),
('nfc-identity-masters','29000000-0000-4000-8000-000000000001/59000000-0000-4000-8000-000000000006/master.png','19000000-0000-4000-8000-000000000001',
  '{"mimetype":"image/webp","size":10,"eTag":"\"0123456789abcdef0123456789abcdef\""}',('{"sha256":"'||repeat('f',64)||'","width":10,"height":10,"md5":"0123456789abcdef0123456789abcdef","bytes":10}')::jsonb, now());

-- ===== Catalogo =====
select ok((select not rolcanlogin and not rolbypassrls and not rolsuper and not rolinherit from pg_roles where rolname='nfc_identity_storage_owner'),
  'Dono tecnico do Storage: sem login, sem BYPASSRLS, sem superusuario');
select ok(not exists (select 1 from pg_auth_members where member=(select oid from pg_roles where rolname='nfc_identity_storage_owner')),
  'Dono tecnico do Storage nao e membro de outro papel');
select ok(not has_table_privilege(r,'nfc_private.identity_storage_writers','SELECT,INSERT,UPDATE,DELETE'),r||' nao acessa o registro de gravadores')
  from unnest(array['authenticated','anon','service_role','nfc_menu_owner','nfc_resolver_executor']) r;
select ok((select prosecdef and pg_get_userbyid(proowner)='nfc_identity_storage_owner' and proconfig @> array['search_path=""'] from pg_proc where oid=f::regprocedure),
  'DEFINER do dono do Storage: '||f)
  from unnest(array['nfc_private.is_identity_storage_writer()','nfc_private.identity_object_registered(text)',
    'nfc_private.register_identity_asset(uuid,uuid)','nfc_private.identity_orphan_candidates()','nfc_private.deny_identity_writer_link()']) f;
select is((select provolatile::text from pg_proc where oid='nfc_private.identity_object_registered(text)'::regprocedure),'v',
  'Objeto registrado? e VOLATILE (enxerga registro concorrente confirmado na reavaliacao da exclusao)');
select ok((select not prosecdef from pg_proc where oid='nfc_private.guard_identity_storage_writer()'::regprocedure),
  'Trava do registro de gravadores e INVOKER (avaliada pelo proprietario, sem RLS)');
select ok(has_function_privilege('authenticated',f,'EXECUTE') and not has_function_privilege('anon',f,'EXECUTE')
  and not has_function_privilege('service_role',f,'EXECUTE'),'Somente authenticated executa '||f)
  from unnest(array['public.nfc_register_identity_asset(uuid,uuid)','public.nfc_identity_orphan_candidates()',
    'nfc_private.is_identity_storage_writer()','nfc_private.identity_object_registered(text)']) f;
select ok(not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
  where p.proname in ('nfc_register_identity_asset','nfc_identity_orphan_candidates','register_identity_asset','identity_orphan_candidates',
    'is_identity_storage_writer','identity_object_registered','deny_identity_writer_link','guard_identity_storage_writer')
    and a.grantee = 0 and a.privilege_type = 'EXECUTE'),'PUBLIC sem EXECUTE nas funcoes do M1.6');
select is((select string_agg(policyname||':'||cmd, ',' order by policyname) from pg_policies where schemaname='storage' and tablename='objects'
  and 'authenticated' = any(roles) and policyname like 'nfc_identity%'),
  'nfc_identity_masters_delete_writer_orphan:DELETE,nfc_identity_masters_insert_writer:INSERT,nfc_identity_masters_select_member_or_admin:SELECT,nfc_identity_masters_select_reader_published:SELECT,nfc_identity_masters_select_writer_orphan:SELECT',
  'Policies do bucket: INSERT so do gravador; SELECT/DELETE do gravador so de orfaos; leitura de membro/ADMIN; NENHUM UPDATE');
select ok(not has_any_column_privilege('nfc_menu_owner','public.nfc_identity_assets','INSERT')
  and not has_column_privilege('nfc_menu_owner','public.nfc_identity_assets','master_object','SELECT'),'Dono dos menus inalterado (M1/M5)');

-- ===== Travas contra elevacao do gravador =====
select throws_ok($$insert into public.organization_members(organization_id,user_id) values ('29000000-0000-4000-8000-000000000001','19000000-0000-4000-8000-000000000001')$$,
  '23514',null,'Gravador NAO pode ser vinculado a empresa');
select throws_ok($$insert into public.user_global_roles(user_id,role) values ('19000000-0000-4000-8000-000000000001','ADMIN_ADSCOM')$$,
  '23514',null,'Gravador NAO pode receber papel global');
select throws_ok($$update public.organization_members set user_id='19000000-0000-4000-8000-000000000001' where user_id='19000000-0000-4000-8000-000000000005'$$,
  '23514',null,'Vinculo existente NAO pode ser transferido para o gravador');
select throws_ok($$insert into nfc_private.identity_storage_writers(user_id) values ('19000000-0000-4000-8000-000000000005')$$,
  '23514',null,'Usuario com vinculo NAO pode virar gravador');
select throws_ok($$insert into nfc_private.identity_storage_writers(user_id) values ('19000000-0000-4000-8000-000000000004')$$,
  '23514',null,'ADMIN NAO pode virar gravador');

-- ===== Gravador: Storage minimo =====
set local request.jwt.claims = '{"sub":"19000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select ok(nfc_private.is_identity_storage_writer(),'Gravador reconhecido');
select lives_ok($$insert into storage.objects(bucket_id,name,owner_id) values ('nfc-identity-masters',
  '29000000-0000-4000-8000-000000000001/59000000-0000-4000-8000-000000000009/master.webp','19000000-0000-4000-8000-000000000001')$$,'Gravador insere no padrao');
select throws_ok(format($$insert into storage.objects(bucket_id,name,owner_id) values ('nfc-identity-masters',%L,'19000000-0000-4000-8000-000000000001')$$, n),
  '42501',null,'Gravador NAO insere fora do padrao: '||n)
  from unnest(array['29000000-0000-4000-8000-000000000001/qualquer.webp','29000000-0000-4000-8000-000000000001/59000000-0000-4000-8000-000000000010/original.jpg',
    '29000000-0000-4000-8000-000000000001/59000000-0000-4000-8000-000000000011/master.gif','../59000000-0000-4000-8000-000000000012/master.webp']) n;
select is((select string_agg(split_part(name,'/',2), ',' order by name) from storage.objects where bucket_id='nfc-identity-masters'),
  '59000000-0000-4000-8000-000000000001,59000000-0000-4000-8000-000000000004,59000000-0000-4000-8000-000000000005,59000000-0000-4000-8000-000000000006,59000000-0000-4000-8000-000000000009,59000000-0000-4000-8000-000000000002',
  'Gravador ve SOMENTE os proprios objetos ainda nao registrados (nao ve o objeto do CLIENTE)');
update storage.objects set name = name || 'x' where bucket_id='nfc-identity-masters';
select is((select count(*)::int from storage.objects where name like '%x'),0,'Gravador NAO altera objetos (sem UPDATE)');
select is((select count(*)::int from public.organizations),0,'Gravador nao le empresas');
select throws_ok($$select public.nfc_register_identity_asset('29000000-0000-4000-8000-000000000001','59000000-0000-4000-8000-000000000001')$$,
  '42501',null,'Gravador NAO registra ativo (sem vinculo)');
select is((select array_agg(o order by o) from public.nfc_identity_orphan_candidates() o),
  array['29000000-0000-4000-8000-000000000001/59000000-0000-4000-8000-000000000004/master.webp'],'Candidatos a orfao: so objetos do gravador, sem registro e com mais de 24 h');
reset role;

-- ===== CLIENTE: nao grava, nao lista orfaos; registra somente com objeto do gravador na propria empresa =====
set local request.jwt.claims = '{"sub":"19000000-0000-4000-8000-000000000002","role":"authenticated"}';
set local role authenticated;
select ok(not nfc_private.is_identity_storage_writer(),'CLIENTE nao e gravador');
select throws_ok($$insert into storage.objects(bucket_id,name,owner_id) values ('nfc-identity-masters',
  '29000000-0000-4000-8000-000000000001/59000000-0000-4000-8000-000000000013/master.webp','19000000-0000-4000-8000-000000000002')$$,'42501',null,'CLIENTE NAO grava (nem no proprio prefixo)');
select throws_ok($$select public.nfc_identity_orphan_candidates()$$,'42501',null,'CLIENTE NAO lista orfaos');
select is((public.nfc_register_identity_asset('29000000-0000-4000-8000-000000000001','59000000-0000-4000-8000-000000000001'))->>'outcome','COMMITTED','CLIENTE A registra objeto do gravador da propria empresa');
select is((public.nfc_register_identity_asset('29000000-0000-4000-8000-000000000001','59000000-0000-4000-8000-000000000001'))->>'outcome','IDEMPOTENT_REPLAY','Registro repetido e idempotente');
select throws_ok(format($$select public.nfc_register_identity_asset(%L,%L)$$, o, a),e,null,d)
  from (values
    ('29000000-0000-4000-8000-000000000002','59000000-0000-4000-8000-000000000002','42501','CLIENTE A NAO registra na empresa B'),
    ('29000000-0000-4000-8000-000000000001','59000000-0000-4000-8000-000000000003','22023','Objeto gravado por CLIENTE (sem processamento) recusado'),
    ('29000000-0000-4000-8000-000000000001','59000000-0000-4000-8000-0000000000ff','22023','Objeto inexistente recusado'),
    ('29000000-0000-4000-8000-000000000001','59000000-0000-4000-8000-000000000006','22023','Extensao e tipo divergentes recusados'),
    ('29000000-0000-4000-8000-000000000002','59000000-0000-4000-8000-000000000001','42501','Mesmo ativo em outra empresa recusado'),
    (null,'59000000-0000-4000-8000-000000000001','22023','Pedido sem empresa recusado')
  ) t(o,a,e,d);
reset role;
select is((select (organization_id, master_object, content_sha256 = repeat('a',64), format, width, height, created_by, unreferenced_since is not null)::text
  from public.nfc_identity_assets where id='59000000-0000-4000-8000-000000000001'),
  '(29000000-0000-4000-8000-000000000001,29000000-0000-4000-8000-000000000001/59000000-0000-4000-8000-000000000001/master.webp,t,webp,640,480,19000000-0000-4000-8000-000000000002,t)',
  'Ativo registrado com caminho, formato (do Storage) e autoria do usuario; nasce sem referencia (limpeza)');
set local request.jwt.claims = '{"sub":"19000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select is((select count(*)::int from storage.objects where split_part(name,'/',2)='59000000-0000-4000-8000-000000000001'),0,'Objeto registrado deixa de ser visivel ao gravador');
reset role;
-- Metadados declarados incoerentes nao viram dado do ativo.
update storage.objects set user_metadata = '{"sha256":"x","width":-1,"height":0}' where split_part(name,'/',2)='59000000-0000-4000-8000-000000000005';
set local request.jwt.claims = '{"sub":"19000000-0000-4000-8000-000000000002","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_register_identity_asset('29000000-0000-4000-8000-000000000001','59000000-0000-4000-8000-000000000005')$$,'22023',null,'Metadados descritivos invalidos recusados');
reset role;
-- Chaves ausentes (objeto vazio) tambem recusam: validacao NULL-segura.
update storage.objects set user_metadata = '{}' where split_part(name,'/',2)='59000000-0000-4000-8000-000000000005';
set local request.jwt.claims = '{"sub":"19000000-0000-4000-8000-000000000002","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_register_identity_asset('29000000-0000-4000-8000-000000000001','59000000-0000-4000-8000-000000000005')$$,'22023',null,'Metadados descritivos sem chaves recusados');
reset role;
-- Revogacao consultada no banco: sem vinculo, sem registro.
delete from public.organization_members where user_id='19000000-0000-4000-8000-000000000002';
set local request.jwt.claims = '{"sub":"19000000-0000-4000-8000-000000000002","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_register_identity_asset('29000000-0000-4000-8000-000000000001','59000000-0000-4000-8000-000000000004')$$,'42501',null,'CLIENTE revogado NAO registra');
reset role;
set local request.jwt.claims = '{"sub":"19000000-0000-4000-8000-000000000004","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_register_identity_asset('29000000-0000-4000-8000-000000000002','59000000-0000-4000-8000-000000000002'))->>'outcome','COMMITTED','ADMIN registra em qualquer empresa');
reset role;
set local request.jwt.claims = '{"sub":"19000000-0000-4000-8000-000000000006","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_register_identity_asset('29000000-0000-4000-8000-000000000001','59000000-0000-4000-8000-000000000004')$$,'42501',null,'Sem vinculo NAO registra');
reset role;
set local role anon;
select throws_ok($$select public.nfc_register_identity_asset('29000000-0000-4000-8000-000000000001','59000000-0000-4000-8000-000000000004')$$,'42501',null,'Anonimo sem EXECUTE');
reset role;

select * from finish();
rollback;
