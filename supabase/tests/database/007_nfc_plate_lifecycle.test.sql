-- SOMENTE LOCAL. Fixtures independentes e rollback, sem alterar testes anteriores.
-- SERIALIZABLE: as RPCs NFC recusam isolamento mais fraco (55000, provado no teste de API).
begin isolation level serializable;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- Usuarios: 1 CLIENTE A, 2 CLIENTE B, 3 ADMIN, 4 sem vinculo, 6 ADMIN a ser revogado.
insert into auth.users(id) values
('17000000-0000-4000-8000-000000000001'), ('17000000-0000-4000-8000-000000000002'),
('17000000-0000-4000-8000-000000000003'), ('17000000-0000-4000-8000-000000000004'),
('17000000-0000-4000-8000-000000000006');
insert into public.organizations(id,name) values
('27000000-0000-4000-8000-000000000001','TESTE CICLO A'), ('27000000-0000-4000-8000-000000000002','TESTE CICLO B');
insert into public.organization_members(organization_id,user_id) values
('27000000-0000-4000-8000-000000000001','17000000-0000-4000-8000-000000000001'),
('27000000-0000-4000-8000-000000000002','17000000-0000-4000-8000-000000000002');
insert into public.user_global_roles(user_id,role) values
('17000000-0000-4000-8000-000000000003','ADMIN_ADSCOM'), ('17000000-0000-4000-8000-000000000006','ADMIN_ADSCOM');
-- P1 A PREPARED; P2 A PREPARED sem configuracao; P3 A INACTIVE (fixture: desativacao nao existe);
-- P4 B PREPARED; P5 A ACTIVE (fixture legada); P6 A PREPARED com destino que nao passa mais na validacao.
insert into public.nfc_plates(id,organization_id,public_code,status,created_by) values
('47000000-0000-4000-8000-000000000001','27000000-0000-4000-8000-000000000001','lcyAAAAAAAAAAAAAAAAAAQ','PREPARED','17000000-0000-4000-8000-000000000003'),
('47000000-0000-4000-8000-000000000002','27000000-0000-4000-8000-000000000001','lcyBBBBBBBBBBBBBBBBBBQ','PREPARED','17000000-0000-4000-8000-000000000003'),
('47000000-0000-4000-8000-000000000003','27000000-0000-4000-8000-000000000001','lcyCCCCCCCCCCCCCCCCCCQ','INACTIVE','17000000-0000-4000-8000-000000000003'),
('47000000-0000-4000-8000-000000000004','27000000-0000-4000-8000-000000000002','lcyDDDDDDDDDDDDDDDDDDQ','PREPARED','17000000-0000-4000-8000-000000000003'),
('47000000-0000-4000-8000-000000000005','27000000-0000-4000-8000-000000000001','lcyEEEEEEEEEEEEEEEEEEQ','ACTIVE','17000000-0000-4000-8000-000000000003'),
('47000000-0000-4000-8000-000000000006','27000000-0000-4000-8000-000000000001','lcyFFFFFFFFFFFFFFFFFFQ','PREPARED','17000000-0000-4000-8000-000000000003');
-- Destino estruturalmente aceito pela tabela, mas recusado pela validacao completa (localhost).
insert into public.nfc_plate_configurations(id,organization_id,plate_id,revision,mode,destination_url,idempotency_key,request_hash,created_by) values
('57000000-0000-4000-8000-000000000006','27000000-0000-4000-8000-000000000001','47000000-0000-4000-8000-000000000006',1,'DIRECT','https://localhost/','lcy-legacy-6',repeat('c',64),'17000000-0000-4000-8000-000000000003');
update public.nfc_plates set configuration_revision=1, current_configuration_id='57000000-0000-4000-8000-000000000006'
  where id='47000000-0000-4000-8000-000000000006';

-- ===== Catalogo: privilegio minimo e superficie exposta =====
select ok((select relrowsecurity from pg_class where oid='public.nfc_plate_status_transitions'::regclass),'RLS habilitada nas transicoes');
select ok(has_table_privilege('authenticated','public.nfc_plate_status_transitions','SELECT'),'authenticated le transicoes (via RLS, so ADMIN)');
select ok(not has_table_privilege('authenticated','public.nfc_plate_status_transitions','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),'authenticated sem escrita direta em transicoes');
select ok(not has_any_column_privilege('authenticated','public.nfc_plate_status_transitions','INSERT,UPDATE'),'authenticated sem escrita por coluna em transicoes');
select ok(not has_table_privilege('anon','public.nfc_plate_status_transitions','SELECT')
  and not has_table_privilege('service_role','public.nfc_plate_status_transitions','SELECT,INSERT,UPDATE,DELETE'),'anon e service_role sem acesso as transicoes');
select ok(not has_column_privilege(r,'public.nfc_plates','status','UPDATE') and not has_column_privilege(r,'public.nfc_plates','lifecycle_revision','UPDATE'),
  'Sem UPDATE de estado para '||r) from unnest(array['authenticated','anon','nfc_configuration_owner']) r;
select ok(has_column_privilege('nfc_lifecycle_owner','public.nfc_plates','status','UPDATE')
  and not has_column_privilege('nfc_lifecycle_owner','public.nfc_plates','current_configuration_id','UPDATE')
  and not has_column_privilege('nfc_lifecycle_owner','public.nfc_plates','organization_id','UPDATE')
  and not has_column_privilege('nfc_lifecycle_owner','public.nfc_plates','public_code','UPDATE'),'Dono do ciclo altera somente estado/revisao');
select ok(not has_table_privilege('nfc_lifecycle_owner','public.nfc_plate_configurations','INSERT,UPDATE,DELETE')
  and not has_table_privilege('nfc_lifecycle_owner','public.nfc_plate_status_transitions','UPDATE,DELETE,TRUNCATE')
  and not has_table_privilege('nfc_lifecycle_owner','public.nfc_plates','INSERT,DELETE,TRUNCATE')
  and not has_table_privilege('nfc_lifecycle_owner','public.organization_members','SELECT'),'Dono do ciclo sem escrita alem do necessario e sem leitura de vinculos');
select ok(has_function_privilege('authenticated','public.nfc_activate_plate(uuid,text,bigint,text)','EXECUTE'),'authenticated executa o wrapper');
select ok(not has_function_privilege('anon','public.nfc_activate_plate(uuid,text,bigint,text)','EXECUTE'),'anon nao executa o wrapper');
select ok(not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
  where p.pronamespace in ('public'::regnamespace,'nfc_private'::regnamespace)
    and p.proname in ('nfc_activate_plate','activate_plate','deny_transition_mutation')
    and a.grantee = 0 and a.privilege_type = 'EXECUTE'),'PUBLIC sem EXECUTE nas rotinas do ciclo de vida');
select ok(not has_function_privilege('authenticated','nfc_private.is_global_admin()','EXECUTE')
  and not has_function_privilege('authenticated','nfc_private.is_https_destination(text)','EXECUTE'),'Helpers continuam fechados para authenticated');
select ok((select not rolcanlogin and not rolsuper and not rolbypassrls and not rolcreaterole and not rolcreatedb
  from pg_roles where rolname='nfc_lifecycle_owner'),'Dono do ciclo sem login, superusuario, BYPASSRLS ou criacao');
select ok(not exists (select 1 from pg_class where relowner=(select oid from pg_roles where rolname='nfc_lifecycle_owner')),'Dono do ciclo nao possui tabelas');
select ok(not exists (select 1 from pg_auth_members where roleid in (select oid from pg_roles where rolname in ('nfc_lifecycle_owner','nfc_configuration_owner'))
  and (inherit_option or set_option)),'Nenhum papel herda ou assume os donos tecnicos');
select ok(not has_schema_privilege('nfc_lifecycle_owner','nfc_private','CREATE') and not has_schema_privilege('nfc_lifecycle_owner','auth','USAGE'),
  'Dono do ciclo sem CREATE no schema privado e sem acesso a auth');
select ok((select prosecdef and pg_get_userbyid(proowner)='nfc_lifecycle_owner' and proconfig @> array['search_path=""']
  from pg_proc where oid='nfc_private.activate_plate(uuid,text,bigint,text)'::regprocedure),'Corpo DEFINER do dono do ciclo, search_path fixo');
select ok((select not prosecdef and proconfig @> array['default_transaction_isolation=serializable']
  from pg_proc where oid='public.nfc_activate_plate(uuid,text,bigint,text)'::regprocedure),'Wrapper INVOKER declara SERIALIZABLE');
select ok(not exists (select 1 from pg_proc where pronamespace='nfc_private'::regnamespace and prosrc ~ '40001'),'Nenhum 40001 manual (PostgREST retentaria)');
-- Incrementos 5 e 6: bloqueios de PLACA e de DESTINO verificados na mesma transacao (D1 encerrada).
select ok((select prosrc ~ 'plate_has_open_block' and prosrc ~ 'destination_has_open_block' and prosrc ~ 'PT423'
  and prosrc !~ 'NAO VERIFICADOS' from pg_proc where oid='nfc_private.activate_plate(uuid,text,bigint,text)'::regprocedure),
  'Bloqueios de placa e de destino verificados na ativacao, sem marcador de lacuna');

-- ===== ADMIN: ativacao, idempotencia, conflitos e precondicoes =====
set local request.jwt.claims = '{"sub":"17000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_configure_plate_direct('47000000-0000-4000-8000-000000000001',0,'lcy-cfg-1','https://shop.example.com/p1'))->>'outcome','COMMITTED','Admin publica destino em PREPARED');
select is((public.nfc_configure_plate_direct('47000000-0000-4000-8000-000000000003',0,'lcy-cfg-3','https://shop.example.com/p3'))->>'outcome','COMMITTED','Admin publica destino em INACTIVE');
select is((public.nfc_configure_plate_direct('47000000-0000-4000-8000-000000000004',0,'lcy-cfg-4','https://b.example.org/p4'))->>'outcome','COMMITTED','Admin publica destino na placa de B');
select is((public.nfc_configure_plate_direct('47000000-0000-4000-8000-000000000005',0,'lcy-cfg-5','https://shop.example.com/p5'))->>'outcome','COMMITTED','Admin publica destino na ACTIVE legada');

select is((public.nfc_activate_plate('47000000-0000-4000-8000-000000000001','PREPARED',1,'act-1'))->>'outcome','COMMITTED','Ativacao inicial PREPARED -> ACTIVE');
select is((public.nfc_activate_plate('47000000-0000-4000-8000-000000000001','PREPARED',1,'act-1'))->>'outcome','IDEMPOTENT_REPLAY','Mesma chave e parametros: resultado original');
select is((public.nfc_activate_plate('47000000-0000-4000-8000-000000000001','PREPARED',1,'act-1'))#>>'{transition,lifecycleRevision}','1','Replay devolve a transicao original');
select throws_ok($$select public.nfc_activate_plate('47000000-0000-4000-8000-000000000001','INACTIVE',1,'act-1')$$,'23505',null,'Mesma chave com parametros diferentes: conflito');
select throws_ok($$select public.nfc_activate_plate('47000000-0000-4000-8000-000000000003','INACTIVE',1,'act-1')$$,'23505',null,'Mesma chave em outra placa: conflito');
select throws_ok($$select public.nfc_activate_plate('47000000-0000-4000-8000-000000000001','PREPARED',1,'act-1b')$$,'PT409',null,'Placa ja ACTIVE: sem transicao duplicada');
select throws_ok($$select public.nfc_activate_plate('47000000-0000-4000-8000-000000000005','PREPARED',1,'act-5')$$,'PT409',null,'ACTIVE -> ACTIVE recusada');
select throws_ok($$select public.nfc_activate_plate('47000000-0000-4000-8000-000000000004','PREPARED',0,'act-4a')$$,'PT409',null,'Revisao de configuracao desatualizada: PT409');
select throws_ok($$select public.nfc_activate_plate('47000000-0000-4000-8000-000000000002','PREPARED',0,'act-2')$$,'PT422',null,'Sem configuracao vigente: PT422');
select throws_ok($$select public.nfc_activate_plate('47000000-0000-4000-8000-000000000006','PREPARED',1,'act-6')$$,'PT422',null,'Destino vigente invalido na revalidacao: PT422');
select is((public.nfc_activate_plate('47000000-0000-4000-8000-000000000003','INACTIVE',1,'act-3'))#>>'{transition,fromStatus}','INACTIVE','Reativacao INACTIVE -> ACTIVE');
select is((public.nfc_activate_plate('47000000-0000-4000-8000-000000000004','PREPARED',1,'act-4'))->>'outcome','COMMITTED','Admin ativa placa de B');
select throws_ok(format($$select public.nfc_activate_plate(%s,%s,%s,%s)$$, p, s, b, k),'22023',null,'Pedido invalido: '||n)
  from (values ('estado ACTIVE',quote_literal('47000000-0000-4000-8000-000000000002'),quote_literal('ACTIVE'),'0',quote_literal('act-x1')),
    ('estado nulo',quote_literal('47000000-0000-4000-8000-000000000002'),'null','0',quote_literal('act-x2')),
    ('base negativa',quote_literal('47000000-0000-4000-8000-000000000002'),quote_literal('PREPARED'),'-1',quote_literal('act-x3')),
    ('chave invalida',quote_literal('47000000-0000-4000-8000-000000000002'),quote_literal('PREPARED'),'0',quote_literal('-x')),
    ('chave nula',quote_literal('47000000-0000-4000-8000-000000000002'),quote_literal('PREPARED'),'0','null'),
    ('placa nula','null',quote_literal('PREPARED'),'0',quote_literal('act-x4'))) t(n,p,s,b,k);
select throws_ok($$select public.nfc_activate_plate('47000000-0000-4000-8000-000000000099','PREPARED',0,'act-99')$$,'42501',null,'Placa inexistente: negacao uniforme');
select throws_ok($$update public.nfc_plates set status='ACTIVE' where id='47000000-0000-4000-8000-000000000002'$$,'42501',null,'Nem admin altera estado diretamente');
select throws_ok($$insert into public.nfc_plate_status_transitions(organization_id,plate_id,lifecycle_revision,from_status,to_status,configuration_id,configuration_revision,idempotency_key,request_hash,created_by)
  values ('27000000-0000-4000-8000-000000000001','47000000-0000-4000-8000-000000000002',1,'PREPARED','ACTIVE','57000000-0000-4000-8000-000000000006',1,'act-dml',repeat('a',64),'17000000-0000-4000-8000-000000000003')$$,'42501',null,'Nem admin insere transicao diretamente');
select throws_ok($$update public.nfc_plate_status_transitions set to_status='ACTIVE'$$,'42501',null,'Nem admin altera transicao');
select throws_ok($$delete from public.nfc_plate_status_transitions$$,'42501',null,'Nem admin exclui transicao');
select is((select count(*) from public.nfc_plate_status_transitions where organization_id in ('27000000-0000-4000-8000-000000000001','27000000-0000-4000-8000-000000000002')),3::bigint,'Admin le transicoes de A e B');
reset role;

-- ===== Auditoria e estado resultante =====
select ok((select p.status='ACTIVE' and p.lifecycle_revision=1 and t.organization_id=p.organization_id and t.lifecycle_revision=1
  and t.from_status='PREPARED' and t.to_status='ACTIVE' and t.configuration_id=p.current_configuration_id and t.configuration_revision=1
  and t.idempotency_key='act-1' and t.created_by='17000000-0000-4000-8000-000000000003' and t.created_at is not null and t.request_hash ~ '^[0-9a-f]{64}$'
  from public.nfc_plates p join public.nfc_plate_status_transitions t on t.plate_id=p.id
  where p.id='47000000-0000-4000-8000-000000000001'),'Transicao registra organizacao, placa, estados, revisoes, configuracao, operacao e autoria');
select is((select count(*) from public.nfc_plate_status_transitions where plate_id='47000000-0000-4000-8000-000000000001'),1::bigint,'Replay e tentativas recusadas nao criam transicoes');
select ok((select status='ACTIVE' and lifecycle_revision=1 from public.nfc_plates where id='47000000-0000-4000-8000-000000000003'),'Reativada com revisao de ciclo 1');
select ok((select bool_and(status='PREPARED' and lifecycle_revision=0) from public.nfc_plates
  where id in ('47000000-0000-4000-8000-000000000002','47000000-0000-4000-8000-000000000006')),'Precondicao nao atendida nao altera estado');
select is((select count(*) from public.nfc_plate_configurations where plate_id='47000000-0000-4000-8000-000000000002'),0::bigint,'Ativacao nao cria conteudo automaticamente');

-- ===== CLIENTE, sem vinculo, anonimo e revogacao =====
set local request.jwt.claims = '{"sub":"17000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_activate_plate('47000000-0000-4000-8000-000000000006','PREPARED',1,'cli-a-act')$$,'42501',null,'CLIENTE nao ativa placa da propria empresa');
select throws_ok($$select public.nfc_activate_plate('47000000-0000-4000-8000-000000000004','PREPARED',1,'cli-a-act-b')$$,'42501',null,'CLIENTE A nao ativa placa de B');
select throws_ok($$update public.nfc_plates set status='ACTIVE' where id='47000000-0000-4000-8000-000000000002'$$,'42501',null,'CLIENTE nao altera estado diretamente');
select is((select count(*) from public.nfc_plate_status_transitions),0::bigint,'CLIENTE nao le historico de transicoes');
-- Integracao com o incremento 2: placa recem-ativada passa a ser configuravel pelo CLIENTE.
select is((public.nfc_configure_plate_direct('47000000-0000-4000-8000-000000000001',1,'lcy-cli-1','https://a.example.com/novo'))->>'outcome','COMMITTED','CLIENTE configura placa ativada');
reset role;
select ok((select status='ACTIVE' and lifecycle_revision=1 and configuration_revision=2 from public.nfc_plates where id='47000000-0000-4000-8000-000000000001'),
  'Publicacao de configuracao nao altera o estado nem o ciclo');
set local request.jwt.claims = '{"sub":"17000000-0000-4000-8000-000000000002","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_activate_plate('47000000-0000-4000-8000-000000000002','PREPARED',0,'cli-b-act')$$,'42501',null,'CLIENTE B nao ativa placa de A');
reset role;
set local request.jwt.claims = '{"sub":"17000000-0000-4000-8000-000000000004","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_activate_plate('47000000-0000-4000-8000-000000000006','PREPARED',1,'none-act')$$,'42501',null,'Sem vinculo nao ativa');
reset role;
set local request.jwt.claims = '';
set local role anon;
select throws_ok($$select public.nfc_activate_plate('47000000-0000-4000-8000-000000000006','PREPARED',1,'anon-act')$$,'42501',null,'Anonimo nao executa');
reset role;
delete from public.user_global_roles where user_id='17000000-0000-4000-8000-000000000006';
set local request.jwt.claims = '{"sub":"17000000-0000-4000-8000-000000000006","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_activate_plate('47000000-0000-4000-8000-000000000006','PREPARED',1,'rev-act')$$,'42501',null,'Admin revogado nega com o mesmo JWT');
select is((select count(*) from public.nfc_plate_status_transitions),0::bigint,'Admin revogado nao le transicoes');
reset role;

-- ===== Integridade pelo banco, inclusive para o proprietario =====
select throws_ok($$update public.nfc_plate_status_transitions set created_by='17000000-0000-4000-8000-000000000001'$$,'23514',null,'Transicao imutavel mesmo para o proprietario');
select throws_ok($$delete from public.nfc_plate_status_transitions$$,'23514',null,'Transicao nao excluivel mesmo pelo proprietario');
select throws_ok($$insert into public.nfc_plate_status_transitions(organization_id,plate_id,lifecycle_revision,from_status,to_status,configuration_id,configuration_revision,idempotency_key,request_hash,created_by)
  select organization_id,plate_id,1,'PREPARED','ACTIVE',configuration_id,configuration_revision,'dup-rev',repeat('d',64),created_by
  from public.nfc_plate_status_transitions where idempotency_key='act-1'$$,'23505',null,'Uma unica transicao por revisao de ciclo');
select throws_ok($$insert into public.nfc_plate_status_transitions(organization_id,plate_id,lifecycle_revision,from_status,to_status,configuration_id,configuration_revision,idempotency_key,request_hash,created_by)
  values ('27000000-0000-4000-8000-000000000001','47000000-0000-4000-8000-000000000002',1,'PREPARED','ACTIVE','57000000-0000-4000-8000-000000000006',1,'fk-cfg',repeat('e',64),'17000000-0000-4000-8000-000000000003')$$,'23503',null,'Configuracao de outra placa recusada pela FK composta');
select throws_ok($$insert into public.nfc_plate_status_transitions(organization_id,plate_id,lifecycle_revision,from_status,to_status,configuration_id,configuration_revision,idempotency_key,request_hash,created_by)
  values ('27000000-0000-4000-8000-000000000002','47000000-0000-4000-8000-000000000006',1,'PREPARED','ACTIVE','57000000-0000-4000-8000-000000000006',1,'fk-org',repeat('f',64),'17000000-0000-4000-8000-000000000003')$$,'23503',null,'Tenant divergente da placa recusado');
select throws_ok(format($$insert into public.nfc_plate_status_transitions(organization_id,plate_id,lifecycle_revision,from_status,to_status,configuration_id,configuration_revision,idempotency_key,request_hash,created_by)
  values ('27000000-0000-4000-8000-000000000001','47000000-0000-4000-8000-000000000006',1,%L,%L,'57000000-0000-4000-8000-000000000006',1,%L,repeat('9',64),'17000000-0000-4000-8000-000000000003')$$, f, t, 'chk-'||f||t),
  '23514',null,'Transicao fora do escopo recusada: '||f||' -> '||t)
  from (values ('ACTIVE','ACTIVE'),('ACTIVE','INACTIVE'),('PREPARED','INACTIVE'),('INACTIVE','PREPARED')) v(f,t);
select throws_ok($$update public.nfc_plates set lifecycle_revision=-1 where id='47000000-0000-4000-8000-000000000002'$$,'23514',null,'Revisao de ciclo nao negativa');
select throws_ok($$update public.nfc_plates set organization_id='27000000-0000-4000-8000-000000000002' where id='47000000-0000-4000-8000-000000000003'$$,'23503',null,'Historico impede mover a placa para outra empresa');
select * from finish();
rollback;
