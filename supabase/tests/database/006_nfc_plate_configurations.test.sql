-- SOMENTE LOCAL. Fixtures independentes e rollback, sem alterar testes anteriores.
-- SERIALIZABLE: a funcao de publicacao recusa isolamento mais fraco (55000).
begin isolation level serializable;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- Usuarios: 1 CLIENTE A, 2 CLIENTE B, 3 ADMIN sem vinculo, 4 sem vinculo, 5 outro CLIENTE A.
insert into auth.users(id) values
('16000000-0000-4000-8000-000000000001'), ('16000000-0000-4000-8000-000000000002'),
('16000000-0000-4000-8000-000000000003'), ('16000000-0000-4000-8000-000000000004'),
('16000000-0000-4000-8000-000000000005');
insert into public.organizations(id,name) values
('26000000-0000-4000-8000-000000000001','TESTE CFG A'), ('26000000-0000-4000-8000-000000000002','TESTE CFG B');
insert into public.organization_members(organization_id,user_id) values
('26000000-0000-4000-8000-000000000001','16000000-0000-4000-8000-000000000001'),
('26000000-0000-4000-8000-000000000002','16000000-0000-4000-8000-000000000002'),
('26000000-0000-4000-8000-000000000001','16000000-0000-4000-8000-000000000005');
insert into public.user_global_roles(user_id,role) values ('16000000-0000-4000-8000-000000000003','ADMIN_ADSCOM');
insert into public.locations(id,organization_id,name) values
('36000000-0000-4000-8000-000000000001','26000000-0000-4000-8000-000000000001','A1');
-- Fixture de estado: ATIVACAO nao existe neste incremento; ACTIVE e inserido pelo proprietario.
insert into public.nfc_plates(id,organization_id,location_id,public_code,status,created_by) values
('46000000-0000-4000-8000-000000000001','26000000-0000-4000-8000-000000000001','36000000-0000-4000-8000-000000000001','cfgAAAAAAAAAAAAAAAAAAQ','PREPARED','16000000-0000-4000-8000-000000000003'),
('46000000-0000-4000-8000-000000000002','26000000-0000-4000-8000-000000000001',null,'cfgBBBBBBBBBBBBBBBBBBQ','ACTIVE','16000000-0000-4000-8000-000000000003'),
('46000000-0000-4000-8000-000000000003','26000000-0000-4000-8000-000000000002',null,'cfgCCCCCCCCCCCCCCCCCCQ','ACTIVE','16000000-0000-4000-8000-000000000003');

-- ===== Catalogo: privilegio minimo e superficie exposta =====
select ok((select relrowsecurity from pg_class where oid='public.nfc_plate_configurations'::regclass),'RLS habilitada em configuracoes');
select ok(has_table_privilege('authenticated','public.nfc_plate_configurations','SELECT'),'authenticated le configuracoes (via RLS)');
select ok(not has_table_privilege('authenticated','public.nfc_plate_configurations','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),'authenticated sem escrita direta em configuracoes');
select ok(not has_any_column_privilege('authenticated','public.nfc_plate_configurations','INSERT,UPDATE'),'authenticated sem escrita por coluna em configuracoes');
select ok(not has_column_privilege('authenticated','public.nfc_plates','current_configuration_id','UPDATE')
  and not has_column_privilege('authenticated','public.nfc_plates','configuration_revision','UPDATE'),'authenticated nao move o ponteiro');
select ok(not has_table_privilege('anon','public.nfc_plate_configurations','SELECT'),'anon sem leitura');
select ok(has_function_privilege('authenticated','public.nfc_configure_plate_direct(uuid,bigint,text,text)','EXECUTE'),'authenticated executa o wrapper');
select ok(not has_function_privilege('anon','public.nfc_configure_plate_direct(uuid,bigint,text,text)','EXECUTE'),'anon nao executa o wrapper');
select ok(not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
  where p.pronamespace in ('public'::regnamespace,'nfc_private'::regnamespace)
    and p.proname in ('nfc_configure_plate_direct','configure_plate_direct','is_global_admin','is_current_member','can_manage','is_https_destination')
    and a.grantee = 0 and a.privilege_type = 'EXECUTE'),'PUBLIC sem EXECUTE nas rotinas NFC');
select ok(not has_schema_privilege('anon','nfc_private','USAGE'),'anon sem acesso ao schema privado');
select ok(not has_function_privilege('authenticated','nfc_private.can_manage(uuid)','EXECUTE')
  and not has_function_privilege('authenticated','nfc_private.is_global_admin()','EXECUTE')
  and not has_function_privilege('authenticated','nfc_private.is_current_member(uuid)','EXECUTE')
  and not has_function_privilege('authenticated','nfc_private.is_https_destination(text)','EXECUTE'),'Helpers privados nao executaveis por authenticated');
select ok((select not rolcanlogin and not rolsuper and not rolbypassrls and not rolcreaterole and not rolcreatedb
  from pg_roles where rolname='nfc_configuration_owner'),'Dono tecnico sem login, superusuario, BYPASSRLS ou criacao');
select ok(not exists (select 1 from pg_class where relowner=(select oid from pg_roles where rolname='nfc_configuration_owner')),'Dono tecnico nao possui tabelas');
select ok(not exists (select 1 from pg_auth_members where roleid=(select oid from pg_roles where rolname='nfc_configuration_owner')
  and (inherit_option or set_option)),'Nenhum papel herda ou assume o dono tecnico');
select ok(not has_schema_privilege('nfc_configuration_owner','nfc_private','CREATE'),'CREATE temporario revogado do dono');
select ok((select prosecdef and pg_get_userbyid(proowner)='nfc_configuration_owner' and proconfig @> array['search_path=""']
  from pg_proc where oid='nfc_private.configure_plate_direct(uuid,bigint,text,text)'::regprocedure),'Corpo DEFINER do dono tecnico, search_path fixo');
select ok((select not prosecdef and proconfig @> array['default_transaction_isolation=serializable']
  from pg_proc where oid='public.nfc_configure_plate_direct(uuid,bigint,text,text)'::regprocedure),'Wrapper INVOKER declara SERIALIZABLE');
select ok(not exists (select 1 from pg_proc where pronamespace='nfc_private'::regnamespace and prosrc ~ '40001'),'Nenhum 40001 manual (PostgREST retentaria)');
-- Guarda de deriva: a identidade do dono tecnico e o mesmo corpo de auth.uid().
select is((select regexp_replace(prosrc,'\s+','','g') from pg_proc where oid='nfc_private.request_uid()'::regprocedure),
  (select regexp_replace(prosrc,'\s+','','g') from pg_proc where oid='auth.uid()'::regprocedure),'request_uid() identico a auth.uid()');
select ok(not has_function_privilege('authenticated','nfc_private.request_uid()','EXECUTE'),'request_uid() nao executavel por authenticated');
select ok(not has_schema_privilege('nfc_configuration_owner','auth','USAGE'),'Dono tecnico sem acesso ao schema auth');

-- ===== ADMIN sem vinculo =====
set local request.jwt.claims = '{"sub":"16000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_configure_plate_direct('46000000-0000-4000-8000-000000000001',0,'adm-k1','https://shop.example.com/a'))->>'outcome','COMMITTED','Admin configura placa PREPARED');
select is((public.nfc_configure_plate_direct('46000000-0000-4000-8000-000000000001',0,'adm-k1','https://shop.example.com/a'))->>'outcome','IDEMPOTENT_REPLAY','Mesma chave e conteudo: replay');
select throws_ok($$select public.nfc_configure_plate_direct('46000000-0000-4000-8000-000000000001',0,'adm-k1','https://shop.example.com/b')$$,'23505',null,'Mesma chave com conteudo diferente: conflito');
select throws_ok($$select public.nfc_configure_plate_direct('46000000-0000-4000-8000-000000000001',0,'adm-k2','https://shop.example.com/b')$$,'PT409',null,'Base desatualizada: PT409 (nao retentavel)');
select is((public.nfc_configure_plate_direct('46000000-0000-4000-8000-000000000001',1,'adm-k2','https://shop.example.com/b?ref=nfc'))->>'outcome','COMMITTED','Nova revisao sobre a base atual');
select throws_ok($$select public.nfc_configure_plate_direct('46000000-0000-4000-8000-000000000099',0,'adm-k3','https://shop.example.com/a')$$,'42501',null,'Placa inexistente: negacao uniforme');
select is((public.nfc_configure_plate_direct('46000000-0000-4000-8000-000000000003',0,'adm-k4','https://b.example.org/'))->>'outcome','COMMITTED','Admin configura placa de B');
select throws_ok(format($$select public.nfc_configure_plate_direct('46000000-0000-4000-8000-000000000001',2,'adm-bad-%s',%L)$$, n, u),'22023',null,'Destino recusado: '||u)
  from (values (1,'http://shop.example.com/a'),(2,'https://localhost/'),(3,'https://10.0.0.1/'),(4,'https://shop.example.com:8443/'),
    (5,'https://shop.example.com/#x'),(6,'https://Shop.example.com/'),(7,'https://shop.example.com'),(8,'https://xn--bcher-kva.example/'),
    (9,'https://shop example.com/'),(10,'https://shop.example.com/%2F'),(11,'https://shop.example.com/a/../b'),(12,'https://user@shop.example.com/'),
    (13,'https://example/'),(14,'https://shop.example.c0m/'),(15,'https://shop.internal.example/x'),(16,'https://shop.example.com/%e2%82%ac'),
    (17,'https://shop.example.com/a\b'),(18,'javascript:alert(1)'),(19,'https://shop.example.com/'||repeat('a',2048))) t(n,u);
select throws_ok($$insert into public.nfc_plate_configurations(organization_id,plate_id,revision,mode,destination_url,idempotency_key,request_hash,created_by)
  values ('26000000-0000-4000-8000-000000000001','46000000-0000-4000-8000-000000000001',9,'DIRECT','https://x.example.com/','adm-dml',repeat('a',64),'16000000-0000-4000-8000-000000000003')$$,'42501',null,'Nem admin insere diretamente');
select throws_ok($$update public.nfc_plate_configurations set destination_url='https://evil.example.com/'$$,'42501',null,'Nem admin altera revisao');
select throws_ok($$delete from public.nfc_plate_configurations$$,'42501',null,'Nem admin exclui revisao');
select throws_ok($$update public.nfc_plates set configuration_revision=0, current_configuration_id=null where id='46000000-0000-4000-8000-000000000001'$$,'42501',null,'Nem admin move o ponteiro diretamente');
select is((select count(*) from public.nfc_plate_configurations where organization_id in ('26000000-0000-4000-8000-000000000001','26000000-0000-4000-8000-000000000002')),3::bigint,'Admin le as revisoes de A e B');
reset role;

select ok((select p.configuration_revision=2 and c.revision=2 and c.destination_url='https://shop.example.com/b?ref=nfc'
  and c.location_id='36000000-0000-4000-8000-000000000001' and c.created_by='16000000-0000-4000-8000-000000000003' and c.mode='DIRECT'
  from public.nfc_plates p join public.nfc_plate_configurations c on c.id=p.current_configuration_id
  where p.id='46000000-0000-4000-8000-000000000001'),'Ponteiro, unidade historica, autoria e modo corretos');
select is((select count(*) from public.nfc_plate_configurations where plate_id='46000000-0000-4000-8000-000000000001'),2::bigint,'Historico preservado: duas revisoes');

-- ===== CLIENTE A =====
set local request.jwt.claims = '{"sub":"16000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_configure_plate_direct('46000000-0000-4000-8000-000000000001',2,'cli-a-1','https://a.example.com/')$$,'42501',null,'CLIENTE nao altera placa PREPARED');
select is((public.nfc_configure_plate_direct('46000000-0000-4000-8000-000000000002',0,'cli-a-2','https://a.example.com/'))->>'outcome','COMMITTED','CLIENTE altera placa ACTIVE da propria empresa');
select throws_ok($$select public.nfc_configure_plate_direct('46000000-0000-4000-8000-000000000003',1,'cli-a-3','https://a.example.com/')$$,'42501',null,'CLIENTE A nao altera placa de B com ID conhecido');
select is((select count(*) from public.nfc_plate_configurations where organization_id='26000000-0000-4000-8000-000000000001'),3::bigint,'A le revisoes de A');
select is((select count(*) from public.nfc_plate_configurations where organization_id='26000000-0000-4000-8000-000000000002'),0::bigint,'A nao le revisoes de B');
select throws_ok($$insert into public.nfc_plate_configurations(organization_id,plate_id,revision,mode,destination_url,idempotency_key,request_hash,created_by)
  values ('26000000-0000-4000-8000-000000000001','46000000-0000-4000-8000-000000000002',2,'DIRECT','https://a.example.com/','cli-dml',repeat('a',64),'16000000-0000-4000-8000-000000000001')$$,'42501',null,'CLIENTE nao insere diretamente');
reset role;

-- ===== CLIENTE B, sem vinculo, sem identidade e anonimo =====
set local request.jwt.claims = '{"sub":"16000000-0000-4000-8000-000000000002","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_configure_plate_direct('46000000-0000-4000-8000-000000000002',1,'cli-b-1','https://b.example.com/')$$,'42501',null,'CLIENTE B nao altera placa de A');
select is((select count(*) from public.nfc_plate_configurations where organization_id='26000000-0000-4000-8000-000000000001'),0::bigint,'B nao le revisoes de A');
reset role;
set local request.jwt.claims = '{"sub":"16000000-0000-4000-8000-000000000004","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_configure_plate_direct('46000000-0000-4000-8000-000000000002',1,'none-1','https://n.example.com/')$$,'42501',null,'Sem vinculo negado');
reset role;
set local request.jwt.claims = '{"role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_configure_plate_direct('46000000-0000-4000-8000-000000000002',1,'nosub-1','https://n.example.com/')$$,'42501',null,'Sem identidade (auth.uid nulo) negado');
reset role;
set local request.jwt.claims = '{}';
set local role anon;
select throws_ok($$select public.nfc_configure_plate_direct('46000000-0000-4000-8000-000000000002',1,'anon-1','https://n.example.com/')$$,'42501',null,'Anonimo nao executa');
reset role;

-- ===== Revogacoes com o mesmo JWT =====
delete from public.organization_members where user_id='16000000-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"sub":"16000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_configure_plate_direct('46000000-0000-4000-8000-000000000002',1,'cli-a-rev','https://a.example.com/r')$$,'42501',null,'Vinculo revogado nega com o mesmo JWT');
reset role;
set local request.jwt.claims = '{"sub":"16000000-0000-4000-8000-000000000005","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_configure_plate_direct('46000000-0000-4000-8000-000000000002',1,'cli-a2-1','https://a2.example.com/'))->>'outcome','COMMITTED','Outro CLIENTE de A continua autorizado (Opcao A)');
reset role;
delete from public.user_global_roles where user_id='16000000-0000-4000-8000-000000000003';
set local request.jwt.claims = '{"sub":"16000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_configure_plate_direct('46000000-0000-4000-8000-000000000003',1,'adm-rev','https://b.example.org/r')$$,'42501',null,'Admin revogado nega com o mesmo JWT');
reset role;

-- ===== Integridade pelo banco, inclusive para o proprietario =====
select throws_ok($$update public.nfc_plate_configurations set destination_url='https://evil.example.com/'$$,'23514',null,'Revisao imutavel mesmo para o proprietario');
select throws_ok($$delete from public.nfc_plate_configurations$$,'23514',null,'Revisao nao excluivel mesmo pelo proprietario');
select throws_ok($$update public.nfc_plates set configuration_revision=1, current_configuration_id=null where id='46000000-0000-4000-8000-000000000002'$$,'23514',null,'Revisao e ponteiro coerentes');
select throws_ok($$update public.nfc_plates set organization_id='26000000-0000-4000-8000-000000000002', location_id=null where id='46000000-0000-4000-8000-000000000002'$$,'23503',null,'Ponteiro impede mover a placa para outra empresa');
set constraints nfc_plate_configurations_complete immediate;
select throws_ok($$insert into public.nfc_plate_configurations(organization_id,plate_id,revision,mode,destination_url,idempotency_key,request_hash,created_by)
  values ('26000000-0000-4000-8000-000000000001','46000000-0000-4000-8000-000000000001',3,'DIRECT','https://o.example.com/','orphan-1',repeat('a',64),'16000000-0000-4000-8000-000000000003')$$,'23514',null,'Revisao orfa sem ponteiro nunca confirma');
select throws_ok($$insert into public.nfc_plate_configurations(organization_id,plate_id,revision,mode,destination_url,idempotency_key,request_hash,created_by)
  values ('26000000-0000-4000-8000-000000000001','46000000-0000-4000-8000-000000000003',1,'DIRECT','https://o.example.com/','orphan-2',repeat('b',64),'16000000-0000-4000-8000-000000000003')$$,'23503',null,'Revisao com tenant divergente da placa recusada pela FK composta');
set constraints nfc_plate_configurations_complete deferred;
-- Retroativo: todas as publicacoes bem-sucedidas desta transacao sao pacotes completos.
select lives_ok($$set constraints all immediate$$,'Todas as revisoes publicadas tem ponteiro coerente');
select is((select count(*) from public.nfc_plate_configurations where organization_id in ('26000000-0000-4000-8000-000000000001','26000000-0000-4000-8000-000000000002')),5::bigint,'Cinco revisoes confirmaveis, nenhuma orfa');
select * from finish();
rollback;
