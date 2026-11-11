-- SOMENTE LOCAL. Fixtures independentes e rollback, sem alterar testes anteriores.
-- SERIALIZABLE: as RPCs NFC recusam isolamento mais fraco (55000, provado no teste de API).
begin isolation level serializable;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- Usuarios: 1 CLIENTE A, 2 CLIENTE B, 3 ADMIN, 4 sem vinculo, 6 ADMIN a ser revogado.
insert into auth.users(id) values
('18000000-0000-4000-8000-000000000001'), ('18000000-0000-4000-8000-000000000002'),
('18000000-0000-4000-8000-000000000003'), ('18000000-0000-4000-8000-000000000004'),
('18000000-0000-4000-8000-000000000006');
insert into public.organizations(id,name) values
('28000000-0000-4000-8000-000000000001','TESTE BLOQ A'), ('28000000-0000-4000-8000-000000000002','TESTE BLOQ B');
insert into public.organization_members(organization_id,user_id) values
('28000000-0000-4000-8000-000000000001','18000000-0000-4000-8000-000000000001'),
('28000000-0000-4000-8000-000000000002','18000000-0000-4000-8000-000000000002');
insert into public.user_global_roles(user_id,role) values
('18000000-0000-4000-8000-000000000003','ADMIN_ADSCOM'), ('18000000-0000-4000-8000-000000000006','ADMIN_ADSCOM');
-- Q1 A PREPARED; Q2 A ACTIVE (fixture legada); Q3 A INACTIVE (fixture); Q4 B PREPARED; Q5 A PREPARED.
insert into public.nfc_plates(id,organization_id,public_code,status,created_by) values
('48000000-0000-4000-8000-000000000001','28000000-0000-4000-8000-000000000001','blkAAAAAAAAAAAAAAAAAAQ','PREPARED','18000000-0000-4000-8000-000000000003'),
('48000000-0000-4000-8000-000000000002','28000000-0000-4000-8000-000000000001','blkBBBBBBBBBBBBBBBBBBQ','ACTIVE','18000000-0000-4000-8000-000000000003'),
('48000000-0000-4000-8000-000000000003','28000000-0000-4000-8000-000000000001','blkCCCCCCCCCCCCCCCCCCQ','INACTIVE','18000000-0000-4000-8000-000000000003'),
('48000000-0000-4000-8000-000000000004','28000000-0000-4000-8000-000000000002','blkDDDDDDDDDDDDDDDDDDQ','PREPARED','18000000-0000-4000-8000-000000000003'),
('48000000-0000-4000-8000-000000000005','28000000-0000-4000-8000-000000000001','blkEEEEEEEEEEEEEEEEEEQ','PREPARED','18000000-0000-4000-8000-000000000003');

-- ===== Catalogo: privilegio minimo e superficie exposta =====
select ok((select relrowsecurity from pg_class where oid='public.nfc_security_blocks'::regclass),'RLS habilitada nos bloqueios');
select ok(has_table_privilege('authenticated','public.nfc_security_blocks','SELECT'),'authenticated le bloqueios (via RLS, so ADMIN)');
select ok(not has_table_privilege('authenticated','public.nfc_security_blocks','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  and not has_any_column_privilege('authenticated','public.nfc_security_blocks','INSERT,UPDATE'),'authenticated sem escrita direta nos bloqueios');
select ok(not has_table_privilege('anon','public.nfc_security_blocks','SELECT')
  and not has_table_privilege('service_role','public.nfc_security_blocks','SELECT,INSERT,UPDATE,DELETE'),'anon e service_role sem acesso aos bloqueios');
select ok(has_column_privilege('nfc_lifecycle_owner','public.nfc_security_blocks','released_reason','UPDATE')
  and not has_column_privilege('nfc_lifecycle_owner','public.nfc_security_blocks','applied_reason','UPDATE')
  and not has_column_privilege('nfc_lifecycle_owner','public.nfc_security_blocks','plate_id','UPDATE')
  and not has_column_privilege('nfc_lifecycle_owner','public.nfc_security_blocks','organization_id','UPDATE')
  and not has_column_privilege('nfc_lifecycle_owner','public.nfc_security_blocks','applied_at','INSERT')
  and not has_column_privilege('nfc_lifecycle_owner','public.nfc_security_blocks','released_at','INSERT')
  and not has_table_privilege('nfc_lifecycle_owner','public.nfc_security_blocks','DELETE,TRUNCATE'),
  'Dono do ciclo: aplica sem data propria, encerra somente campos de desbloqueio, nunca exclui');
select ok(not exists (select 1 from pg_class where relowner=(select oid from pg_roles where rolname='nfc_lifecycle_owner')),'Dono do ciclo continua sem tabelas');
select ok(not has_schema_privilege('nfc_lifecycle_owner','nfc_private','CREATE'),'CREATE temporario revogado do dono do ciclo');
select ok(not exists (select 1 from pg_auth_members where roleid=(select oid from pg_roles where rolname='nfc_lifecycle_owner') and (inherit_option or set_option)),
  'Nenhum papel herda ou assume o dono do ciclo');
select ok((select bool_and(prosecdef and pg_get_userbyid(proowner)='nfc_lifecycle_owner' and proconfig @> array['search_path=""']) from pg_proc
  where oid in ('nfc_private.block_plate(uuid,text,text)'::regprocedure,'nfc_private.unblock_plate(uuid,uuid,text,text)'::regprocedure,
    'nfc_private.activate_plate(uuid,text,bigint,text)'::regprocedure)),'Corpos DEFINER do dono do ciclo, search_path fixo');
select ok((select bool_and(not prosecdef and proconfig @> array['default_transaction_isolation=serializable']) from pg_proc
  where oid in ('public.nfc_block_plate(uuid,text,text)'::regprocedure,'public.nfc_unblock_plate(uuid,uuid,text,text)'::regprocedure)),
  'Wrappers INVOKER declaram SERIALIZABLE');
select ok(has_function_privilege('authenticated','public.nfc_block_plate(uuid,text,text)','EXECUTE')
  and has_function_privilege('authenticated','public.nfc_unblock_plate(uuid,uuid,text,text)','EXECUTE')
  and not has_function_privilege('anon','public.nfc_block_plate(uuid,text,text)','EXECUTE')
  and not has_function_privilege('anon','public.nfc_unblock_plate(uuid,uuid,text,text)','EXECUTE'),'Somente authenticated executa os wrappers');
select ok(not has_function_privilege('authenticated','nfc_private.plate_has_open_block(uuid)','EXECUTE')
  and not has_function_privilege('authenticated','nfc_private.normalize_block_reason(text)','EXECUTE')
  and not has_function_privilege('authenticated','nfc_private.is_valid_block_reason(text)','EXECUTE')
  and has_function_privilege('nfc_lifecycle_owner','nfc_private.plate_has_open_block(uuid)','EXECUTE')
  and has_function_privilege('nfc_lifecycle_owner','nfc_private.normalize_block_reason(text)','EXECUTE'),'Helpers privados somente para o dono do ciclo');
select ok(not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
  where p.pronamespace in ('public'::regnamespace,'nfc_private'::regnamespace)
    and p.proname in ('nfc_block_plate','nfc_unblock_plate','block_plate','unblock_plate','plate_has_open_block',
      'normalize_block_reason','is_valid_block_reason','guard_security_block')
    and a.grantee = 0 and a.privilege_type = 'EXECUTE'),'PUBLIC sem EXECUTE nas rotinas de bloqueio');
select ok(not exists (select 1 from pg_proc where pronamespace='nfc_private'::regnamespace and prosrc ~ '40001'),'Nenhum 40001 manual (PostgREST retentaria)');

-- ===== Normalizacao deterministica do motivo (E4/E6) =====
select is(nfc_private.normalize_block_reason(E'  Uso\t indevido\n\n da placa  '),'Uso indevido da placa','Espacos, tabs e quebras viram um espaco; extremidades removidas');
select is(nfc_private.normalize_block_reason(E'Ac\u0327a\u0303o suspeita\u00A0\u2003detectada'),E'Ação suspeita detectada','NFC e espacos Unicode normalizados');
select is(nfc_private.normalize_block_reason('Denuncia: URL https://Ex.com/A?b=1 FALSA'),'Denuncia: URL https://Ex.com/A?b=1 FALSA','Caixa, pontuacao e conteudo preservados');
select ok(nfc_private.is_valid_block_reason(repeat('a',10)) and nfc_private.is_valid_block_reason(repeat('b',500))
  and not nfc_private.is_valid_block_reason(repeat('a',9)) and not nfc_private.is_valid_block_reason(repeat('a',501)),'Limites de 10 e 500 caracteres');
select ok(not nfc_private.is_valid_block_reason(r), 'Motivo invalido recusado: '||n)
  from (values ('controle',E'Motivo com \u0007 sino'),('bidi',E'Motivo com \u202E invertido'),('zero-width',E'Motivo com\u200Bjuncao'),
    ('nao normalizado',' Motivo com espaco'),('espaco duplo','Motivo  com espaco'),('NFD',E'Ac\u0327a\u0303o suspeita detectada'),('nulo',null)) t(n,r);
select is(nfc_private.normalize_block_reason('         a'),'a','Somente espacos nao contam para o minimo');

-- ===== ADMIN: bloqueio, idempotencia com motivo, desbloqueio e estado preservado =====
set local request.jwt.claims = '{"sub":"18000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_configure_plate_direct(p,0,'blq-cfg-'||right(p::text,1),'https://shop.example.com/'||right(p::text,1)))->>'outcome','COMMITTED','Admin publica destino '||right(p::text,1))
  from unnest(array['48000000-0000-4000-8000-000000000001','48000000-0000-4000-8000-000000000003',
    '48000000-0000-4000-8000-000000000004','48000000-0000-4000-8000-000000000005']::uuid[]) p;
create temp table blk(name text primary key, id uuid) on commit drop;
insert into blk select 'q1a', ((public.nfc_block_plate('48000000-0000-4000-8000-000000000001','blk-1','Uso indevido da placa'))#>>'{block,id}')::uuid;
select ok((select id is not null from blk where name='q1a'),'Admin bloqueia placa PREPARED');
select is((public.nfc_block_plate('48000000-0000-4000-8000-000000000001','blk-1','Uso indevido da placa'))->>'outcome','IDEMPOTENT_REPLAY','Mesma chave e motivo: replay');
select is((public.nfc_block_plate('48000000-0000-4000-8000-000000000001','blk-1',E'  Uso\tindevido\n da placa '))#>>'{block,id}',
  (select id::text from blk where name='q1a'),'Mesma chave e motivo normalizado igual: replay do episodio original');
select throws_ok($$select public.nfc_block_plate('48000000-0000-4000-8000-000000000001','blk-1','Outro motivo diferente')$$,'23505',null,'Mesma chave com motivo diferente: conflito');
select throws_ok($$select public.nfc_block_plate('48000000-0000-4000-8000-000000000005','blk-1','Uso indevido da placa')$$,'23505',null,'Mesma chave em outra placa: conflito');
select throws_ok($$select public.nfc_block_plate('48000000-0000-4000-8000-000000000001','blk-1b','Uso indevido da placa')$$,'PT409',null,'Placa ja bloqueada: sem segundo episodio');
select ok(not ((public.nfc_block_plate('48000000-0000-4000-8000-000000000001','blk-1','Uso indevido da placa'))::text ~ 'indevido'),'Resposta nao expoe o motivo');
-- D1 (1): ativacao de placa PREPARED bloqueada recusada, sem transicao.
select throws_ok($$select public.nfc_activate_plate('48000000-0000-4000-8000-000000000001','PREPARED',1,'blq-act-1')$$,'PT423',null,'Placa PREPARED bloqueada nao ativa (PT423)');
select throws_ok($$select public.nfc_unblock_plate('48000000-0000-4000-8000-000000000001','58000000-0000-4000-8000-000000000099','ubk-x','Bloqueio revisado')$$,'PT409',null,'Desbloqueio exige o episodio exato');
select throws_ok(format($$select public.nfc_unblock_plate('48000000-0000-4000-8000-000000000001',%L,'blk-1','Bloqueio revisado')$$,(select id from blk where name='q1a')),
  '23505',null,'Chave de aplicacao nao serve para desbloqueio');
select throws_ok(format($$select public.nfc_unblock_plate('48000000-0000-4000-8000-000000000005',%L,'ubk-y','Bloqueio revisado')$$,(select id from blk where name='q1a')),
  'PT409',null,'Episodio de outra placa nao desbloqueia');
-- D1 (5): desbloqueio nao altera estado nem cria transicao.
select is((public.nfc_unblock_plate('48000000-0000-4000-8000-000000000001',(select id from blk where name='q1a'),'ubk-1','Bloqueio revisado e encerrado'))->>'outcome','COMMITTED','Admin desbloqueia o episodio exato');
select is((public.nfc_unblock_plate('48000000-0000-4000-8000-000000000001',(select id from blk where name='q1a'),'ubk-1',E'Bloqueio  revisado e\nencerrado'))->>'outcome','IDEMPOTENT_REPLAY','Desbloqueio: mesma chave e motivo normalizado igual, replay');
select throws_ok(format($$select public.nfc_unblock_plate('48000000-0000-4000-8000-000000000001',%L,'ubk-1','Outro motivo de desbloqueio')$$,(select id from blk where name='q1a')),
  '23505',null,'Desbloqueio: mesma chave com motivo diferente, conflito');
select throws_ok(format($$select public.nfc_unblock_plate('48000000-0000-4000-8000-000000000001',%L,'ubk-2','Bloqueio revisado e encerrado')$$,(select id from blk where name='q1a')),
  'PT409',null,'Episodio ja encerrado: desbloqueio duplicado recusado');
select throws_ok($$select public.nfc_block_plate('48000000-0000-4000-8000-000000000001','ubk-1','Uso indevido da placa')$$,'23505',null,'Chave de desbloqueio nao serve para bloqueio');
reset role;
select ok((select status='PREPARED' and lifecycle_revision=0 from public.nfc_plates where id='48000000-0000-4000-8000-000000000001')
  and not exists (select 1 from public.nfc_plate_status_transitions where plate_id='48000000-0000-4000-8000-000000000001'),'Bloquear/desbloquear nao altera estado nem cria transicao');
select ok((select applied_reason='Uso indevido da placa' and applied_by='18000000-0000-4000-8000-000000000003' and applied_at is not null
  and released_reason='Bloqueio revisado e encerrado' and released_by='18000000-0000-4000-8000-000000000003' and released_at >= applied_at
  and apply_idempotency_key='blk-1' and release_idempotency_key='ubk-1' and apply_request_hash ~ '^[0-9a-f]{64}$' and release_request_hash ~ '^[0-9a-f]{64}$'
  and organization_id='28000000-0000-4000-8000-000000000001' and target_type='PLATE'
  from public.nfc_security_blocks where id=(select id from blk where name='q1a')),'Episodio registra organizacao, placa, motivos normalizados, autoria, datas, chaves e hashes');

set local role authenticated;
-- Desbloquear nao ativou: a ativacao segue explicita e agora e permitida.
select is((public.nfc_activate_plate('48000000-0000-4000-8000-000000000001','PREPARED',1,'blq-act-2'))->>'outcome','COMMITTED','Apos desbloqueio, ativacao explicita permitida');
-- D1 (6): bloqueio posterior de placa ACTIVE nao muda o estado.
insert into blk select 'q1b', ((public.nfc_block_plate('48000000-0000-4000-8000-000000000001','blk-2','Nova suspeita de abuso'))#>>'{block,id}')::uuid;
-- D1 (7): replay de ativacao anterior ao bloqueio nao contorna nem cria transicao.
select is((public.nfc_activate_plate('48000000-0000-4000-8000-000000000001','PREPARED',1,'blq-act-2'))->>'outcome','IDEMPOTENT_REPLAY','Replay de ativacao anterior ao bloqueio: resultado original');
-- D1 (2): reativacao de placa INACTIVE bloqueada recusada.
select is((public.nfc_block_plate('48000000-0000-4000-8000-000000000003','blk-3','Placa extraviada pelo cliente'))->>'outcome','COMMITTED','Admin bloqueia placa INACTIVE');
select throws_ok($$select public.nfc_activate_plate('48000000-0000-4000-8000-000000000003','INACTIVE',1,'blq-act-3')$$,'PT423',null,'Placa INACTIVE bloqueada nao reativa (PT423)');
select is((public.nfc_block_plate('48000000-0000-4000-8000-000000000002','blk-4','Copia nao autorizada detectada'))->>'outcome','COMMITTED','Admin bloqueia placa ACTIVE');
-- D1 (8): bloqueio de placa de outra organizacao nao afeta a placa.
select is((public.nfc_block_plate('48000000-0000-4000-8000-000000000004','blk-5','Bloqueio da empresa B'))->>'outcome','COMMITTED','Admin bloqueia placa de B');
select is((public.nfc_activate_plate('48000000-0000-4000-8000-000000000005','PREPARED',1,'blq-act-5'))->>'outcome','COMMITTED','Bloqueios de outras placas/empresa nao afetam a placa');
select throws_ok(format($$select public.nfc_block_plate('48000000-0000-4000-8000-000000000005','blk-bad-%s',%L)$$, n, r),'22023',null,'Motivo recusado: '||n)
  from (values (1,'curto'),(2,E'Motivo com \u0007 sino'),(3,E'Motivo com \u202E bidi'),(4,'         a'),(5,repeat('x',501))) t(n,r);
select throws_ok($$select public.nfc_block_plate('48000000-0000-4000-8000-000000000005','blk-null',null)$$,'22023',null,'Motivo nulo recusado');
select throws_ok($$select public.nfc_block_plate('48000000-0000-4000-8000-000000000005','-x','Motivo valido aqui')$$,'22023',null,'Chave invalida recusada');
select throws_ok($$select public.nfc_block_plate(null,'blk-np','Motivo valido aqui')$$,'22023',null,'Placa nula recusada');
select throws_ok($$select public.nfc_unblock_plate('48000000-0000-4000-8000-000000000005',null,'ubk-np','Motivo valido aqui')$$,'22023',null,'Episodio esperado nulo recusado');
select throws_ok($$select public.nfc_block_plate('48000000-0000-4000-8000-000000000099','blk-99','Motivo valido aqui')$$,'42501',null,'Placa inexistente: negacao uniforme');
select throws_ok($$insert into public.nfc_security_blocks(organization_id,target_type,plate_id,applied_reason,applied_by,apply_idempotency_key,apply_request_hash)
  values ('28000000-0000-4000-8000-000000000001','PLATE','48000000-0000-4000-8000-000000000005','Motivo valido aqui','18000000-0000-4000-8000-000000000003','dml-1',repeat('a',64))$$,'42501',null,'Nem admin insere bloqueio diretamente');
select throws_ok($$update public.nfc_security_blocks set applied_reason='Motivo alterado aqui'$$,'42501',null,'Nem admin altera bloqueio diretamente');
select throws_ok($$delete from public.nfc_security_blocks$$,'42501',null,'Nem admin exclui bloqueio');
select throws_ok($$select nfc_private.plate_has_open_block('48000000-0000-4000-8000-000000000001')$$,'42501',null,'authenticated nao chama o helper privado diretamente');
select is((select count(*) from public.nfc_security_blocks where organization_id in ('28000000-0000-4000-8000-000000000001','28000000-0000-4000-8000-000000000002')),5::bigint,'Admin le os episodios de A e B (Q1 duas vezes, Q2, Q3 e Q4)');
reset role;
select ok((select status='ACTIVE' and lifecycle_revision=1 from public.nfc_plates where id='48000000-0000-4000-8000-000000000001')
  and (select count(*)=1 from public.nfc_plate_status_transitions where plate_id='48000000-0000-4000-8000-000000000001'),'Placa ACTIVE bloqueada continua ACTIVE com uma unica transicao');
select ok((select status='INACTIVE' and lifecycle_revision=0 from public.nfc_plates where id='48000000-0000-4000-8000-000000000003')
  and (select status='ACTIVE' from public.nfc_plates where id='48000000-0000-4000-8000-000000000002'),'Bloqueio nunca altera o estado operacional');

-- ===== D1 (9): CLIENTE, sem vinculo, anonimo e ADMIN revogado =====
set local request.jwt.claims = '{"sub":"18000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_block_plate('48000000-0000-4000-8000-000000000005','cli-blk','Motivo do cliente aqui')$$,'42501',null,'CLIENTE nao bloqueia placa da propria empresa');
select throws_ok(format($$select public.nfc_unblock_plate('48000000-0000-4000-8000-000000000001',%L,'cli-ubk','Motivo do cliente aqui')$$,(select id from blk where name='q1b')),
  '42501',null,'CLIENTE nao desbloqueia placa da propria empresa');
select is((select count(*) from public.nfc_security_blocks),0::bigint,'CLIENTE nao le bloqueios nem motivos');
select throws_ok($$select public.nfc_block_plate('48000000-0000-4000-8000-000000000099','cli-blk-x','Motivo do cliente aqui')$$,'42501',null,'CLIENTE: placa inexistente com a mesma negacao');
reset role;
set local request.jwt.claims = '{"sub":"18000000-0000-4000-8000-000000000002","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_block_plate('48000000-0000-4000-8000-000000000005','clib-blk','Motivo do cliente B')$$,'42501',null,'CLIENTE B nao bloqueia placa de A');
select is((select count(*) from public.nfc_security_blocks),0::bigint,'CLIENTE B nao le bloqueios');
reset role;
set local request.jwt.claims = '{"sub":"18000000-0000-4000-8000-000000000004","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_block_plate('48000000-0000-4000-8000-000000000005','none-blk','Motivo sem vinculo')$$,'42501',null,'Sem vinculo nao bloqueia');
reset role;
set local request.jwt.claims = '';
set local role anon;
select throws_ok($$select public.nfc_block_plate('48000000-0000-4000-8000-000000000005','anon-blk','Motivo anonimo aqui')$$,'42501',null,'Anonimo nao executa bloqueio');
select throws_ok($$select public.nfc_unblock_plate('48000000-0000-4000-8000-000000000005','58000000-0000-4000-8000-000000000001','anon-ubk','Motivo anonimo aqui')$$,'42501',null,'Anonimo nao executa desbloqueio');
reset role;
delete from public.user_global_roles where user_id='18000000-0000-4000-8000-000000000006';
set local request.jwt.claims = '{"sub":"18000000-0000-4000-8000-000000000006","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_block_plate('48000000-0000-4000-8000-000000000005','rev-blk','Motivo admin revogado')$$,'42501',null,'Admin revogado nega com o mesmo JWT');
select is((select count(*) from public.nfc_security_blocks),0::bigint,'Admin revogado nao le bloqueios');
reset role;

-- ===== Integridade dos episodios pelo banco, inclusive para o proprietario =====
select throws_ok(format($$update public.nfc_security_blocks set applied_reason='Motivo trocado aqui' where id=%L$$,(select id from blk where name='q1b')),'23514',null,'Aplicacao imutavel');
select throws_ok(format($$update public.nfc_security_blocks set applied_by='18000000-0000-4000-8000-000000000001' where id=%L$$,(select id from blk where name='q1b')),'23514',null,'Autoria da aplicacao imutavel');
select throws_ok($$delete from public.nfc_security_blocks$$,'23514',null,'Episodios nao excluiveis mesmo pelo proprietario');
select throws_ok(format($$update public.nfc_security_blocks set released_reason='Encerramento alterado' where id=%L$$,(select id from blk where name='q1a')),'23514',null,'Desbloqueio registrado nao muda');
select throws_ok(format($$update public.nfc_security_blocks set released_reason=null,released_at=null,released_by=null,release_idempotency_key=null,release_request_hash=null where id=%L$$,
  (select id from blk where name='q1a')),'23514',null,'Episodio encerrado nao reabre');
select throws_ok(format($$update public.nfc_security_blocks set released_at=now() where id=%L$$,(select id from blk where name='q1b')),'23514',null,'Encerramento parcial recusado (atomico)');
select throws_ok(format($$update public.nfc_security_blocks set released_reason='Encerramento retroativo',released_at=applied_at - interval '1 day',
  released_by='18000000-0000-4000-8000-000000000003',release_idempotency_key='own-ubk',release_request_hash=repeat('f',64) where id=%L$$,
  (select id from blk where name='q1b')),'23514',null,'Encerramento anterior a aplicacao recusado');
select throws_ok($$insert into public.nfc_security_blocks(organization_id,target_type,plate_id,applied_reason,applied_by,apply_idempotency_key,apply_request_hash)
  values ('28000000-0000-4000-8000-000000000001','PLATE','48000000-0000-4000-8000-000000000001','Segundo bloqueio aberto','18000000-0000-4000-8000-000000000003','own-2',repeat('a',64))$$,
  '23505',null,'No maximo um bloqueio aberto por placa');
select throws_ok($$insert into public.nfc_security_blocks(organization_id,target_type,plate_id,applied_reason,applied_by,apply_idempotency_key,apply_request_hash)
  values ('28000000-0000-4000-8000-000000000002','PLATE','48000000-0000-4000-8000-000000000005','Organizacao divergente','18000000-0000-4000-8000-000000000003','own-3',repeat('a',64))$$,
  '23503',null,'Placa e organizacao coerentes (FK composta)');
select throws_ok($$insert into public.nfc_security_blocks(organization_id,target_type,plate_id,applied_reason,applied_by,apply_idempotency_key,apply_request_hash)
  values ('28000000-0000-4000-8000-000000000001','DESTINATION',null,'Destino fora do escopo','18000000-0000-4000-8000-000000000003','own-4',repeat('a',64))$$,
  '23514',null,'Bloqueio de destino ainda nao aceito');
select throws_ok(format($$insert into public.nfc_security_blocks(organization_id,target_type,plate_id,applied_reason,applied_by,apply_idempotency_key,apply_request_hash)
  values ('28000000-0000-4000-8000-000000000001','PLATE','48000000-0000-4000-8000-000000000005',%L,'18000000-0000-4000-8000-000000000003','own-r%s',repeat('a',64))$$, r, n),
  '23514',null,'Motivo fora do contrato recusado pela tabela: '||n)
  from (values (1,' Motivo nao normalizado'),(2,E'Motivo com \u202E bidi'),(3,'curto')) t(n,r);
select is((select count(*) from public.nfc_security_blocks where plate_id='48000000-0000-4000-8000-000000000001'),2::bigint,'Historico de episodios preservado');
select * from finish();
rollback;
