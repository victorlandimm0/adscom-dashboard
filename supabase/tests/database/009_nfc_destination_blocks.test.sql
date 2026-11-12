-- SOMENTE LOCAL. Fixtures independentes e rollback, sem alterar testes anteriores.
begin isolation level serializable;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- Usuarios: 1 CLIENTE A, 2 CLIENTE B, 3 ADMIN, 4 sem vinculo, 6 ADMIN a ser revogado.
insert into auth.users(id) values
('19000000-0000-4000-8000-000000000001'), ('19000000-0000-4000-8000-000000000002'),
('19000000-0000-4000-8000-000000000003'), ('19000000-0000-4000-8000-000000000004'),
('19000000-0000-4000-8000-000000000006');
insert into public.organizations(id,name) values
('29000000-0000-4000-8000-000000000001','TESTE DEST A'), ('29000000-0000-4000-8000-000000000002','TESTE DEST B');
insert into public.organization_members(organization_id,user_id) values
('29000000-0000-4000-8000-000000000001','19000000-0000-4000-8000-000000000001'),
('29000000-0000-4000-8000-000000000002','19000000-0000-4000-8000-000000000002');
insert into public.user_global_roles(user_id,role) values
('19000000-0000-4000-8000-000000000003','ADMIN_ADSCOM'), ('19000000-0000-4000-8000-000000000006','ADMIN_ADSCOM');
-- D1 A PREPARED; D2 A ACTIVE; D3 A INACTIVE; D4 B PREPARED; D5 A ACTIVE (publicacao pelo CLIENTE).
insert into public.nfc_plates(id,organization_id,public_code,status,created_by) values
('49000000-0000-4000-8000-000000000001','29000000-0000-4000-8000-000000000001','dstAAAAAAAAAAAAAAAAAAQ','PREPARED','19000000-0000-4000-8000-000000000003'),
('49000000-0000-4000-8000-000000000002','29000000-0000-4000-8000-000000000001','dstBBBBBBBBBBBBBBBBBBQ','ACTIVE','19000000-0000-4000-8000-000000000003'),
('49000000-0000-4000-8000-000000000003','29000000-0000-4000-8000-000000000001','dstCCCCCCCCCCCCCCCCCCQ','INACTIVE','19000000-0000-4000-8000-000000000003'),
('49000000-0000-4000-8000-000000000004','29000000-0000-4000-8000-000000000002','dstDDDDDDDDDDDDDDDDDDQ','PREPARED','19000000-0000-4000-8000-000000000003'),
('49000000-0000-4000-8000-000000000005','29000000-0000-4000-8000-000000000001','dstEEEEEEEEEEEEEEEEEEQ','ACTIVE','19000000-0000-4000-8000-000000000003');
create temp table ids(name text primary key, id uuid) on commit drop;
grant all on ids to authenticated, anon;

-- ===== Catalogo: extensao aditiva e privilegio minimo =====
select has_column('public','nfc_security_blocks','destination_url','Coluna destination_url');
select has_column('public','nfc_security_blocks','affected_plates_at_apply','Coluna affected_plates_at_apply');
select ok((select indisunique and pg_get_expr(indpred, indrelid) ~ 'DESTINATION' from pg_index
  where indexrelid='public.nfc_security_blocks_open_destination_key'::regclass),'Indice unico parcial de destino aberto');
select ok(exists (select 1 from pg_constraint where conname='nfc_security_blocks_organization_fkey' and contype='f'),'FK propria para organizacao');
select ok(has_column_privilege('nfc_configuration_owner','public.nfc_security_blocks',c,'SELECT'),'Dono de configuracao le '||c)
  from unnest(array['organization_id','target_type','destination_url','released_at']) c;
select ok(not has_column_privilege('nfc_configuration_owner','public.nfc_security_blocks',c,'SELECT'),'Dono de configuracao NAO le '||c)
  from unnest(array['applied_reason','applied_by','applied_at','apply_idempotency_key','apply_request_hash','released_reason',
    'released_by','release_idempotency_key','release_request_hash','affected_plates_at_apply','id']) c;
-- 08D.1: plate_id passou a ser legivel pelo dono de configuracao (bloqueio de PLACA no alcance); ver 014.
select ok(not has_table_privilege('nfc_configuration_owner','public.nfc_security_blocks','INSERT,UPDATE,DELETE,TRUNCATE')
  and not has_any_column_privilege('nfc_configuration_owner','public.nfc_security_blocks','INSERT,UPDATE'),'Dono de configuracao sem escrita em bloqueios');
select ok(has_column_privilege('nfc_lifecycle_owner','public.nfc_security_blocks','destination_url','INSERT')
  and has_column_privilege('nfc_lifecycle_owner','public.nfc_security_blocks','affected_plates_at_apply','INSERT')
  and not has_column_privilege('nfc_lifecycle_owner','public.nfc_security_blocks','destination_url','UPDATE')
  and not has_column_privilege('nfc_lifecycle_owner','public.nfc_security_blocks','affected_plates_at_apply','UPDATE'),
  'Dono do ciclo insere URL/contagem e nunca as altera');
select ok(not has_table_privilege('service_role','public.nfc_security_blocks','SELECT,INSERT,UPDATE,DELETE')
  and not has_table_privilege('anon','public.nfc_security_blocks','SELECT'),'service_role e anon continuam sem acesso aos bloqueios');
select ok((select bool_and(prosecdef and pg_get_userbyid(proowner)='nfc_lifecycle_owner' and proconfig @> array['search_path=""']) from pg_proc
  where oid in ('nfc_private.block_destination(uuid,text,text,text)'::regprocedure,'nfc_private.unblock_destination(uuid,uuid,text,text)'::regprocedure)),
  'Corpos DEFINER do dono do ciclo, search_path fixo');
select ok((select bool_and(not prosecdef and proconfig @> array['default_transaction_isolation=serializable']) from pg_proc
  where oid in ('public.nfc_block_destination(uuid,text,text,text)'::regprocedure,'public.nfc_unblock_destination(uuid,uuid,text,text)'::regprocedure)),
  'Wrappers INVOKER declaram SERIALIZABLE');
select ok(has_function_privilege('authenticated','public.nfc_block_destination(uuid,text,text,text)','EXECUTE')
  and not has_function_privilege('anon','public.nfc_block_destination(uuid,text,text,text)','EXECUTE')
  and not has_function_privilege('anon','public.nfc_unblock_destination(uuid,uuid,text,text)','EXECUTE'),'Somente authenticated executa os wrappers');
select ok(not has_function_privilege(r,'nfc_private.destination_has_open_block(uuid,text)','EXECUTE')
  and not has_function_privilege(r,'nfc_private.configuration_destination_blocked(uuid,text)','EXECUTE'),'Helpers de destino fechados para '||r)
  from unnest(array['authenticated','anon','service_role']) r;
select ok(not has_function_privilege('nfc_configuration_owner','nfc_private.destination_has_open_block(uuid,text)','EXECUTE')
  and not has_function_privilege('nfc_lifecycle_owner','nfc_private.configuration_destination_blocked(uuid,text)','EXECUTE'),
  'Cada dono executa somente o proprio helper (resolver/ADMIN vs publicacao)');
select ok((select pg_get_userbyid(proowner)='nfc_configuration_owner' and not prosecdef from pg_proc
  where oid='nfc_private.configuration_destination_blocked(uuid,text)'::regprocedure),'Helper F5 do dono de configuracao, INVOKER');
select ok((select pg_get_userbyid(proowner)='nfc_configuration_owner' and prosecdef from pg_proc
  where oid='nfc_private.configure_plate_direct(uuid,bigint,text,text)'::regprocedure)
  and has_function_privilege('authenticated','nfc_private.configure_plate_direct(uuid,bigint,text,text)','EXECUTE'),'Configuracao preserva dono e ACL');
select ok(not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
  where p.pronamespace in ('public'::regnamespace,'nfc_private'::regnamespace)
    and p.proname in ('nfc_block_destination','nfc_unblock_destination','block_destination','unblock_destination',
      'destination_has_open_block','configuration_destination_blocked','is_https_destination')
    and a.grantee = 0 and a.privilege_type = 'EXECUTE'),'PUBLIC sem EXECUTE nas rotinas de destino');
select ok(not has_schema_privilege('nfc_lifecycle_owner','nfc_private','CREATE') and not has_schema_privilege('nfc_configuration_owner','nfc_private','CREATE'),
  'CREATE temporario revogado dos donos');
select ok(not exists (select 1 from pg_auth_members where roleid in (select oid from pg_roles where rolname in ('nfc_lifecycle_owner','nfc_configuration_owner'))
  and (inherit_option or set_option)),'Nenhum papel herda ou assume os donos tecnicos');
select ok(not exists (select 1 from pg_proc where pronamespace='nfc_private'::regnamespace and prosrc ~ '40001'),'Nenhum 40001 manual');

-- ===== F3: contrato do validador em SQL (diferencial completo no harness de API) =====
select ok(nfc_private.is_https_destination(u),'URL aceita: '||u) from unnest(array['https://shop.example.com/a','https://shop.example.com/a%20b',
  'https://shop.example.com/a?q=%3D%26','https://shop.example.com/%C3%A9','https://shop.example.com/a?x=1&y=2','https://shop.example.com/menu/']) u;
select ok(not nfc_private.is_https_destination(u),'URL recusada: '||u) from unnest(array['https://shop.example.com/%61','https://shop.example.com/%41',
  'https://shop.example.com/%30','https://shop.example.com/%2D','https://shop.example.com/%2E%2E/x','https://shop.example.com/%5F','https://shop.example.com/%7E',
  'https://shop.example.com/a?q=%61','https://shop.example.com/%2e','https://shop.example.com/%2F','https://Shop.example.com/','https://shop.example.com:443/']) u;

-- ===== ADMIN: bloqueio, idempotencia, impacto e isolamento entre organizacoes =====
set local request.jwt.claims = '{"sub":"19000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_configure_plate_direct(p,0,'dst-cfg-'||right(p::text,1),'https://shop.example.com/x'))->>'outcome','COMMITTED','Destino compartilhado publicado em '||right(p::text,1))
  from unnest(array['49000000-0000-4000-8000-000000000001','49000000-0000-4000-8000-000000000002','49000000-0000-4000-8000-000000000003',
    '49000000-0000-4000-8000-000000000004']::uuid[]) p;
select is((public.nfc_configure_plate_direct('49000000-0000-4000-8000-000000000005',0,'dst-cfg-5','https://shop.example.com/ok'))->>'outcome','COMMITTED','D5 com destino permitido');
insert into ids select 'a1', ((public.nfc_block_destination('29000000-0000-4000-8000-000000000001','https://shop.example.com/x','dbk-1','Phishing denunciado no destino'))#>>'{block,id}')::uuid;
select is((select affected_plates_at_apply from public.nfc_security_blocks where id=(select id from ids where name='a1')),3,'F6: tres placas de A afetadas na aplicacao (B nao conta)');
select is((public.nfc_block_destination('29000000-0000-4000-8000-000000000001','https://shop.example.com/x','dbk-1','Phishing denunciado no destino'))->>'outcome','IDEMPOTENT_REPLAY','Mesma chave e parametros: replay');
select is((public.nfc_block_destination('29000000-0000-4000-8000-000000000001','https://shop.example.com/x','dbk-1',E'  Phishing  denunciado\nno destino '))#>>'{block,id}',
  (select id::text from ids where name='a1'),'Motivo com mesma forma normalizada: replay do episodio original');
select throws_ok($$select public.nfc_block_destination('29000000-0000-4000-8000-000000000001','https://shop.example.com/x','dbk-1','Outro motivo de bloqueio')$$,'23505',null,'Mesma chave com outro motivo');
select throws_ok($$select public.nfc_block_destination('29000000-0000-4000-8000-000000000001','https://shop.example.com/y','dbk-1','Phishing denunciado no destino')$$,'23505',null,'Mesma chave com outra URL');
select throws_ok($$select public.nfc_block_destination('29000000-0000-4000-8000-000000000002','https://shop.example.com/x','dbk-1','Phishing denunciado no destino')$$,'23505',null,'Mesma chave em outra organizacao');
select throws_ok($$select public.nfc_block_destination('29000000-0000-4000-8000-000000000001','https://shop.example.com/x','dbk-1b','Phishing denunciado no destino')$$,'PT409',null,'Destino ja bloqueado na organizacao');
select ok(not ((public.nfc_block_destination('29000000-0000-4000-8000-000000000001','https://shop.example.com/x','dbk-1','Phishing denunciado no destino'))::text ~ 'Phishing'),'Resposta nao expoe o motivo');
select throws_ok(format($$select public.nfc_block_destination('29000000-0000-4000-8000-000000000001',%L,'dbk-bad-%s','Motivo valido aqui')$$, u, n),'22023',null,'URL fora do contrato: '||u)
  from (values (1,'https://shop.example.com/%78'),(2,'http://shop.example.com/x'),(3,'https://Shop.example.com/x'),(4,'https://shop.example.com'),(5,'https://localhost/')) t(n,u);
select throws_ok($$select public.nfc_block_destination('29000000-0000-4000-8000-000000000001','https://shop.example.com/z','dbk-r','curto')$$,'22023',null,'Motivo invalido');
select throws_ok($$select public.nfc_block_destination(null,'https://shop.example.com/z','dbk-n','Motivo valido aqui')$$,'22023',null,'Organizacao nula');
select throws_ok($$select public.nfc_block_destination('29000000-0000-4000-8000-000000000099','https://shop.example.com/z','dbk-99','Motivo valido aqui')$$,'42501',null,'Organizacao inexistente: negacao uniforme');
-- D1 (3): ativacao e reativacao com destino vigente bloqueado.
select throws_ok($$select public.nfc_activate_plate('49000000-0000-4000-8000-000000000001','PREPARED',1,'dst-act-1')$$,'PT423',null,'PREPARED com destino bloqueado nao ativa');
select throws_ok($$select public.nfc_activate_plate('49000000-0000-4000-8000-000000000003','INACTIVE',1,'dst-act-3')$$,'PT423',null,'INACTIVE com destino bloqueado nao reativa');
-- F5: publicacao do destino bloqueado recusada (inclusive ADMIN); outro destino permitido.
select throws_ok($$select public.nfc_configure_plate_direct('49000000-0000-4000-8000-000000000005',1,'dst-cfg-5b','https://shop.example.com/x')$$,'PT423',null,'Publicar destino bloqueado: PT423');
select is((public.nfc_configure_plate_direct('49000000-0000-4000-8000-000000000005',1,'dst-cfg-5c','https://shop.example.com/x?ref=1'))->>'outcome','COMMITTED',
  'Variacao distinta (F1, comparacao exata) nao e bloqueada');
-- Isolamento: o bloqueio de A nao afeta B; a mesma URL pode ser bloqueada em B por episodio proprio.
select is((public.nfc_activate_plate('49000000-0000-4000-8000-000000000004','PREPARED',1,'dst-act-4'))->>'outcome','COMMITTED','Placa de B com a mesma URL ativa');
insert into ids select 'b1', ((public.nfc_block_destination('29000000-0000-4000-8000-000000000002','https://shop.example.com/x','dbk-b1','Bloqueio proprio da empresa B'))#>>'{block,id}')::uuid;
select is((select affected_plates_at_apply from public.nfc_security_blocks where id=(select id from ids where name='b1')),1,'Bloqueio de B conta somente a placa de B');
select throws_ok($$select nfc_private.destination_has_open_block('29000000-0000-4000-8000-000000000001','https://shop.example.com/x')$$,'42501',null,'authenticated nao chama helper do resolver');
select throws_ok($$select nfc_private.configuration_destination_blocked('29000000-0000-4000-8000-000000000001','https://shop.example.com/x')$$,'42501',null,'authenticated nao chama helper F5');
reset role;
select ok((select status='PREPARED' and lifecycle_revision=0 from public.nfc_plates where id='49000000-0000-4000-8000-000000000001')
  and (select status='ACTIVE' from public.nfc_plates where id='49000000-0000-4000-8000-000000000002')
  and (select status='INACTIVE' from public.nfc_plates where id='49000000-0000-4000-8000-000000000003'),'Bloquear destino nao altera estados');
select ok((select count(*)=1 and bool_and(destination_url='https://shop.example.com/x') from public.nfc_plate_configurations
  where plate_id in ('49000000-0000-4000-8000-000000000002')),'Revisoes existentes nao sao reescritas');
select ok((select count(*)=0 from public.nfc_plate_status_transitions where plate_id in ('49000000-0000-4000-8000-000000000001','49000000-0000-4000-8000-000000000003')),
  'Recusas nao criam transicoes');

-- ===== CLIENTE, sem vinculo, anonimo e ADMIN revogado =====
set local request.jwt.claims = '{"sub":"19000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_configure_plate_direct('49000000-0000-4000-8000-000000000005',2,'cli-dst-1','https://shop.example.com/x')$$,'PT423',null,
  'F5: CLIENTE nao publica destino bloqueado pela RPC');
select is((public.nfc_configure_plate_direct('49000000-0000-4000-8000-000000000005',2,'cli-dst-2','https://shop.example.com/permitido'))->>'outcome','COMMITTED','CLIENTE publica destino permitido');
select throws_ok($$select public.nfc_block_destination('29000000-0000-4000-8000-000000000001','https://shop.example.com/z','cli-dbk','Motivo do cliente aqui')$$,'42501',null,'CLIENTE nao bloqueia destino');
select throws_ok(format($$select public.nfc_unblock_destination('29000000-0000-4000-8000-000000000001',%L,'cli-dub','Motivo do cliente aqui')$$,(select id from ids where name='a1')),
  '42501',null,'CLIENTE nao desbloqueia destino');
select is((select count(*) from public.nfc_security_blocks),0::bigint,'CLIENTE nao le bloqueios, motivos, autoria ou chaves');
reset role;
set local request.jwt.claims = '{"sub":"19000000-0000-4000-8000-000000000002","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_block_destination('29000000-0000-4000-8000-000000000001','https://shop.example.com/z','clib-dbk','Motivo do cliente B')$$,'42501',null,'CLIENTE B nao bloqueia em A');
reset role;
set local request.jwt.claims = '{"sub":"19000000-0000-4000-8000-000000000004","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_block_destination('29000000-0000-4000-8000-000000000001','https://shop.example.com/z','none-dbk','Motivo sem vinculo')$$,'42501',null,'Sem vinculo nao bloqueia');
reset role;
set local request.jwt.claims = '';
set local role anon;
select throws_ok($$select public.nfc_block_destination('29000000-0000-4000-8000-000000000001','https://shop.example.com/z','anon-dbk','Motivo anonimo aqui')$$,'42501',null,'Anonimo nao executa');
reset role;
delete from public.user_global_roles where user_id='19000000-0000-4000-8000-000000000006';
set local request.jwt.claims = '{"sub":"19000000-0000-4000-8000-000000000006","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_block_destination('29000000-0000-4000-8000-000000000001','https://shop.example.com/z','rev-dbk','Motivo admin revogado')$$,'42501',null,'Admin revogado nega com o mesmo JWT');
reset role;

-- ===== Desbloqueio exato e contagem historica preservada =====
set local request.jwt.claims = '{"sub":"19000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_unblock_destination('29000000-0000-4000-8000-000000000001','59000000-0000-4000-8000-000000000099','dub-x','Bloqueio revisado aqui')$$,'PT409',null,'Desbloqueio exige o episodio exato');
select throws_ok(format($$select public.nfc_unblock_destination('29000000-0000-4000-8000-000000000001',%L,'dub-b','Bloqueio revisado aqui')$$,(select id from ids where name='b1')),
  'PT409',null,'Episodio de outra organizacao nao desbloqueia');
select is((public.nfc_unblock_destination('29000000-0000-4000-8000-000000000001',(select id from ids where name='a1'),'dub-1','Analise concluida sem risco'))->>'outcome','COMMITTED','Desbloqueio do episodio exato');
select is((public.nfc_unblock_destination('29000000-0000-4000-8000-000000000001',(select id from ids where name='a1'),'dub-1','Analise  concluida sem risco'))->>'outcome','IDEMPOTENT_REPLAY','Desbloqueio: replay normalizado');
select throws_ok(format($$select public.nfc_unblock_destination('29000000-0000-4000-8000-000000000001',%L,'dub-1','Outro motivo de desbloqueio')$$,(select id from ids where name='a1')),
  '23505',null,'Desbloqueio: mesma chave com outro motivo');
select throws_ok(format($$select public.nfc_unblock_destination('29000000-0000-4000-8000-000000000001',%L,'dub-2','Analise concluida sem risco')$$,(select id from ids where name='a1')),
  'PT409',null,'Episodio ja encerrado');
select throws_ok(format($$select public.nfc_unblock_plate('49000000-0000-4000-8000-000000000001',%L,'ubk-dst','Analise concluida sem risco')$$,(select id from ids where name='b1')),
  'PT409',null,'RPC de placa nao encerra episodio de destino');
select is((public.nfc_activate_plate('49000000-0000-4000-8000-000000000001','PREPARED',1,'dst-act-1b'))->>'outcome','COMMITTED','Desbloquear nao ativa; ativacao explicita permitida');
insert into ids select 'a2', ((public.nfc_block_destination('29000000-0000-4000-8000-000000000001','https://shop.example.com/x','dbk-2','Reincidencia de phishing detectada'))#>>'{block,id}')::uuid;
select is((public.nfc_configure_plate_direct('49000000-0000-4000-8000-000000000002',1,'dst-cfg-2b','https://shop.example.com/novo'))->>'outcome','COMMITTED',
  'Editar para destino permitido continua possivel com o antigo bloqueado');
reset role;
select is((select affected_plates_at_apply from public.nfc_security_blocks where id=(select id from ids where name='a2')),3,
  'F6: contagem na aplicacao (D1, D2 e D3) preservada apos D2 mudar de destino');
select is((select count(*)::int from public.nfc_plates p join public.nfc_plate_configurations c on c.id=p.current_configuration_id
  where p.organization_id='29000000-0000-4000-8000-000000000001' and c.destination_url='https://shop.example.com/x'),2,'Impacto atual (2) difere do historico (3)');
select ok((select released_reason='Analise concluida sem risco' and released_by='19000000-0000-4000-8000-000000000003' and released_at >= applied_at
  and applied_reason='Phishing denunciado no destino' and applied_by='19000000-0000-4000-8000-000000000003' and destination_url='https://shop.example.com/x'
  and target_type='DESTINATION' and plate_id is null and apply_request_hash ~ '^[0-9a-f]{64}$' and release_request_hash ~ '^[0-9a-f]{64}$'
  from public.nfc_security_blocks where id=(select id from ids where name='a1')),'Episodio registra URL, organizacao, motivos, autoria, datas e hashes');

-- ===== Integridade dos episodios de destino, inclusive para o proprietario =====
select throws_ok(format($$update public.nfc_security_blocks set destination_url='https://shop.example.com/w' where id=%L$$,(select id from ids where name='a2')),'23514',null,'URL do episodio imutavel');
select throws_ok(format($$update public.nfc_security_blocks set affected_plates_at_apply=0 where id=%L$$,(select id from ids where name='a2')),'23514',null,'Contagem historica imutavel');
select throws_ok(format($$delete from public.nfc_security_blocks where id=%L$$,(select id from ids where name='a2')),'23514',null,'Episodio de destino nao excluivel');
select throws_ok(format($$update public.nfc_security_blocks set released_reason='Encerramento alterado' where id=%L$$,(select id from ids where name='a1')),'23514',null,'Desbloqueio registrado nao muda');
select throws_ok(format($$insert into public.nfc_security_blocks(organization_id,target_type,plate_id,destination_url,affected_plates_at_apply,applied_reason,applied_by,apply_idempotency_key,apply_request_hash)
  values ('29000000-0000-4000-8000-000000000001',%L,%s,%s,%s,'Motivo valido aqui','19000000-0000-4000-8000-000000000003','own-t%s',repeat('a',64))$$, t, p, u, c, n),
  '23514',null,'Alvo incoerente recusado: '||n)
  from (values (1,'DESTINATION',quote_literal('49000000-0000-4000-8000-000000000001'),quote_literal('https://shop.example.com/q'),'0'),
    (2,'DESTINATION','null','null','0'),(3,'DESTINATION','null',quote_literal('https://shop.example.com/q'),'null'),
    (4,'PLATE',quote_literal('49000000-0000-4000-8000-000000000001'),quote_literal('https://shop.example.com/q'),'null'),
    (5,'PLATE',quote_literal('49000000-0000-4000-8000-000000000001'),'null','1'),
    (6,'DESTINATION','null',quote_literal('http://shop.example.com/q'),'0'),(7,'DESTINATION','null','null','-1')) v(n,t,p,u,c);
select throws_ok($$insert into public.nfc_security_blocks(organization_id,target_type,destination_url,affected_plates_at_apply,applied_reason,applied_by,apply_idempotency_key,apply_request_hash)
  values ('29000000-0000-4000-8000-000000000001','DESTINATION','https://shop.example.com/x',0,'Segundo bloqueio aberto','19000000-0000-4000-8000-000000000003','own-dup',repeat('a',64))$$,
  '23505',null,'No maximo um bloqueio aberto por organizacao e URL');
select throws_ok($$insert into public.nfc_security_blocks(organization_id,target_type,destination_url,affected_plates_at_apply,applied_reason,applied_by,apply_idempotency_key,apply_request_hash)
  values ('29000000-0000-4000-8000-000000000098','DESTINATION','https://shop.example.com/q',0,'Organizacao inexistente','19000000-0000-4000-8000-000000000003','own-org',repeat('a',64))$$,
  '23503',null,'FK de organizacao recusa empresa inexistente');
select is((select count(*) from public.nfc_security_blocks where target_type='DESTINATION' and released_at is null and destination_url='https://shop.example.com/x'),2::bigint,
  'Mesma URL aberta em A e em B, episodios independentes');
select * from finish();
rollback;
