-- SOMENTE LOCAL. Fixtures independentes e rollback, sem alterar testes anteriores.
begin isolation level serializable;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
-- Credencial operacional nao e estado de instalacao. O contrato de criacao sem senha
-- e verificado em tests/nfc-resolver-migration.test.mjs. Somente digest privado temporario.
create temp table executor_credential_guard on commit drop as
  select md5(coalesce(rolpassword, '')) as digest from pg_authid where rolname='nfc_resolver_executor';

-- ===== Catalogo: papeis, privilegios minimos e superficie =====
select is((select count(*) from nfc_private.public_hosts), 0::bigint, 'H7: hosts publicos inicialmente vazios');
select ok((select not rolcanlogin and not rolsuper and not rolbypassrls and not rolinherit and not rolcreaterole and not rolcreatedb and not rolreplication
  from pg_roles where rolname='nfc_resolver_owner'),'Dono do resolver sem login, superusuario, BYPASSRLS, heranca ou criacao');
select ok((select rolcanlogin and not rolsuper and not rolbypassrls and not rolinherit and not rolcreaterole and not rolcreatedb and not rolreplication
  and rolconnlimit = 5 from pg_roles where rolname='nfc_resolver_executor'),'Executor com login, CONNECTION LIMIT 5 e sem atributos privilegiados');
select ok((select rolconfig @> array['statement_timeout=1s','idle_in_transaction_session_timeout=5s','default_transaction_read_only=on']
  from pg_roles where rolname='nfc_resolver_executor'),'H6: limites e somente leitura no proprio papel');
select ok(not exists (select 1 from pg_auth_members m where m.member=(select oid from pg_roles where rolname='nfc_resolver_executor')),'Executor nao e membro de nenhum papel');
select ok(not exists (select 1 from pg_auth_members where roleid in (select oid from pg_roles where rolname in ('nfc_resolver_owner','nfc_resolver_executor'))
  and (inherit_option or set_option)),'Ninguem herda ou assume os papeis do resolver');
select ok(not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname in ('public','nfc_private','auth','storage') and c.relkind in ('r','v','m','p','f')
    and (has_table_privilege('nfc_resolver_executor', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      or has_any_column_privilege('nfc_resolver_executor', c.oid, 'SELECT,INSERT,UPDATE,REFERENCES'))),'Executor sem nenhum acesso a tabelas');
select is((select array_agg(p.oid::regprocedure::text order by 1) from pg_proc p
  where p.pronamespace in ('public'::regnamespace,'nfc_private'::regnamespace) and has_function_privilege('nfc_resolver_executor', p.oid, 'EXECUTE')),
  -- M3.0: a funcao de imagem (mesma resolucao interna); 08F.2: a leitura do Pix publicado (mesma resolucao interna).
  array['nfc_private.resolve_plate(text)','nfc_private.resolve_plate_identity_image(text,text,text)','nfc_private.resolve_plate_pix(text)','nfc_private.resolve_plate_wifi(text)'],
  'Executor executa somente resolve_plate, a funcao de imagem e as leituras do Pix e do Wi-Fi (public e nfc_private)');
select ok(has_schema_privilege('nfc_resolver_executor','nfc_private','USAGE') and not has_schema_privilege('nfc_resolver_executor','nfc_private','CREATE')
  and not has_schema_privilege('nfc_resolver_executor','public','CREATE'),'Executor sem CREATE');
select ok(not exists (select 1 from pg_class where relowner in (select oid from pg_roles where rolname in ('nfc_resolver_owner','nfc_resolver_executor'))),
  'Papeis do resolver nao possuem tabelas');
select ok((select prosecdef and provolatile='s' and pg_get_userbyid(proowner)='nfc_resolver_owner' and proconfig @> array['search_path=""']
  from pg_proc where oid='nfc_private.resolve_plate(text)'::regprocedure),'resolve_plate: DEFINER, STABLE, dono do resolver, search_path fixo');
select ok(not has_function_privilege(r,'nfc_private.resolve_plate(text)','EXECUTE') and not has_function_privilege(r,'nfc_private.is_public_host_destination(text)','EXECUTE')
  and not has_table_privilege(r,'nfc_private.public_hosts','SELECT,INSERT,UPDATE,DELETE'),'Sem acesso ao resolver/hosts: '||r)
  from unnest(array['anon','authenticated','service_role']) r;
select ok(not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
  where p.oid in ('nfc_private.resolve_plate(text)'::regprocedure,'nfc_private.is_public_host_destination(text)'::regprocedure)
    and a.grantee = 0 and a.privilege_type = 'EXECUTE'),'PUBLIC sem EXECUTE nas rotinas do resolver');
select ok(has_column_privilege('nfc_resolver_owner','public.nfc_plates',c,'SELECT'),'Dono le placa: '||c)
  from unnest(array['id','organization_id','public_code','status','current_configuration_id','configuration_revision']) c;
select ok(not has_column_privilege('nfc_resolver_owner','public.nfc_plates',c,'SELECT'),'Dono NAO le placa: '||c)
  from unnest(array['location_id','created_at','created_by','lifecycle_revision']) c;
select ok(not has_column_privilege('nfc_resolver_owner','public.nfc_plate_configurations',c,'SELECT'),'Dono NAO le configuracao: '||c)
  from unnest(array['idempotency_key','request_hash','created_by','created_at']) c;
-- M3.0: a unidade da configuracao passa a ser lida (identidade efetiva por unidade, somente do publicado).
select ok(has_column_privilege('nfc_resolver_owner','public.nfc_plate_configurations','location_id','SELECT'),'Dono le a unidade da configuracao (M3.0)');
select ok(not has_column_privilege('nfc_resolver_owner','public.nfc_security_blocks',c,'SELECT'),'Dono NAO le bloqueio: '||c)
  from unnest(array['applied_reason','applied_by','applied_at','apply_idempotency_key','released_reason','released_by','release_idempotency_key','id','affected_plates_at_apply']) c;
select ok(not has_any_column_privilege('nfc_resolver_owner', c.oid, 'INSERT,UPDATE') and not has_table_privilege('nfc_resolver_owner', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE'),
  'Dono do resolver sem escrita: '||c.relname) from pg_class c where c.oid in ('public.nfc_plates'::regclass,'public.nfc_plate_configurations'::regclass,
  'public.nfc_security_blocks'::regclass,'nfc_private.public_hosts'::regclass);
select ok(not has_table_privilege('nfc_resolver_owner','public.organizations','SELECT') and not has_table_privilege('nfc_resolver_owner','public.locations','SELECT')
  and not has_table_privilege('nfc_resolver_owner','public.organization_members','SELECT') and not has_table_privilege('nfc_resolver_owner','public.user_global_roles','SELECT')
  and not has_table_privilege('nfc_resolver_owner','public.nfc_plate_status_transitions','SELECT'),'Dono do resolver sem acesso a organizacoes, unidades, vinculos, papeis e transicoes');
select ok(not has_schema_privilege('nfc_resolver_owner','nfc_private','CREATE') and not has_schema_privilege('nfc_configuration_owner','nfc_private','CREATE')
  and not has_schema_privilege('nfc_lifecycle_owner','nfc_private','CREATE'),'CREATE temporario revogado dos donos');

-- ===== Fixtures =====
insert into auth.users(id) values ('1a000000-0000-4000-8000-000000000003');
insert into public.user_global_roles(user_id,role) values ('1a000000-0000-4000-8000-000000000003','ADMIN_ADSCOM');
insert into public.organizations(id,name) values ('2a000000-0000-4000-8000-000000000001','TESTE RES A'),('2a000000-0000-4000-8000-000000000002','TESTE RES B');
-- R1 ACTIVE valida; R2 PREPARED; R3 INACTIVE; R4 ACTIVE sem configuracao; R5 ACTIVE bloqueada; R6 ACTIVE destino bloqueado em A;
-- R7 B ACTIVE mesmo destino de R6; R8 ACTIVE destino legado invalido (H8); R9 ACTIVE destino em host publico ficticio.
insert into public.nfc_plates(id,organization_id,public_code,status,created_by) values
('4a000000-0000-4000-8000-000000000001','2a000000-0000-4000-8000-000000000001','resAAAAAAAAAAAAAAAAAAQ','ACTIVE','1a000000-0000-4000-8000-000000000003'),
('4a000000-0000-4000-8000-000000000002','2a000000-0000-4000-8000-000000000001','resBBBBBBBBBBBBBBBBBBQ','PREPARED','1a000000-0000-4000-8000-000000000003'),
('4a000000-0000-4000-8000-000000000003','2a000000-0000-4000-8000-000000000001','resCCCCCCCCCCCCCCCCCCQ','INACTIVE','1a000000-0000-4000-8000-000000000003'),
('4a000000-0000-4000-8000-000000000004','2a000000-0000-4000-8000-000000000001','resDDDDDDDDDDDDDDDDDDQ','ACTIVE','1a000000-0000-4000-8000-000000000003'),
('4a000000-0000-4000-8000-000000000005','2a000000-0000-4000-8000-000000000001','resEEEEEEEEEEEEEEEEEEQ','ACTIVE','1a000000-0000-4000-8000-000000000003'),
('4a000000-0000-4000-8000-000000000006','2a000000-0000-4000-8000-000000000001','resFFFFFFFFFFFFFFFFFFQ','ACTIVE','1a000000-0000-4000-8000-000000000003'),
('4a000000-0000-4000-8000-000000000007','2a000000-0000-4000-8000-000000000002','resGGGGGGGGGGGGGGGGGGQ','ACTIVE','1a000000-0000-4000-8000-000000000003'),
('4a000000-0000-4000-8000-000000000008','2a000000-0000-4000-8000-000000000001','resHHHHHHHHHHHHHHHHHHQ','ACTIVE','1a000000-0000-4000-8000-000000000003'),
('4a000000-0000-4000-8000-000000000009','2a000000-0000-4000-8000-000000000001','resIIIIIIIIIIIIIIIIIIQ','ACTIVE','1a000000-0000-4000-8000-000000000003');
-- R8: destino legado que a tabela aceita estruturalmente, mas o validador atual (H8) recusa.
insert into public.nfc_plate_configurations(id,organization_id,plate_id,revision,mode,destination_url,idempotency_key,request_hash,created_by) values
('5a000000-0000-4000-8000-000000000008','2a000000-0000-4000-8000-000000000001','4a000000-0000-4000-8000-000000000008',1,'DIRECT','https://loja.test/','res-legacy-8',repeat('a',64),'1a000000-0000-4000-8000-000000000003');
update public.nfc_plates set configuration_revision=1, current_configuration_id='5a000000-0000-4000-8000-000000000008' where id='4a000000-0000-4000-8000-000000000008';

set local request.jwt.claims = '{"sub":"1a000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_configure_plate_direct(p::uuid,0,'res-cfg-'||right(p,1),u))->>'outcome','COMMITTED','Destino publicado em '||right(p,1))
  from (values ('4a000000-0000-4000-8000-000000000001','https://shop.example.com/r1?x=1'),('4a000000-0000-4000-8000-000000000002','https://shop.example.com/r2'),
    ('4a000000-0000-4000-8000-000000000003','https://shop.example.com/r3'),('4a000000-0000-4000-8000-000000000005','https://shop.example.com/r5'),
    ('4a000000-0000-4000-8000-000000000006','https://shop.example.com/shared'),('4a000000-0000-4000-8000-000000000007','https://shop.example.com/shared'),
    ('4a000000-0000-4000-8000-000000000009','https://nfc-resolver.example.org/p/resAAAAAAAAAAAAAAAAAAQ')) v(p,u);
select is((public.nfc_block_plate('4a000000-0000-4000-8000-000000000005','res-blk-5','Placa reportada como clonada'))->>'outcome','COMMITTED','R5 bloqueada');
select is((public.nfc_block_destination('2a000000-0000-4000-8000-000000000001','https://shop.example.com/shared','res-dbk-6','Destino com phishing reportado'))->>'outcome','COMMITTED','Destino de R6 bloqueado em A');
reset role;

-- O executor nao enxerga o pgTAP (sem acesso ao schema extensions): como executor, somente registra
-- decisoes e SQLSTATEs em uma tabela temporaria; as assercoes rodam depois, como postgres.
create temp table res(n text primary key, v jsonb) on commit drop;
grant select, insert on res to nfc_resolver_executor;
grant nfc_resolver_executor to postgres with inherit false, set true;
set local role nfc_resolver_executor;
insert into res select n, nfc_private.resolve_plate(c)
  from (values ('valida','resAAAAAAAAAAAAAAAAAAQ'),('PREPARED','resBBBBBBBBBBBBBBBBBBQ'),('INACTIVE','resCCCCCCCCCCCCCCCCCCQ'),
    ('ACTIVE sem configuracao','resDDDDDDDDDDDDDDDDDDQ'),('placa bloqueada','resEEEEEEEEEEEEEEEEEEQ'),
    ('destino bloqueado na organizacao','resFFFFFFFFFFFFFFFFFFQ'),('mesma URL em B','resGGGGGGGGGGGGGGGGGGQ'),
    ('destino legado invalido (H8)','resHHHHHHHHHHHHHHHHHHQ'),('host publico nao configurado','resIIIIIIIIIIIIIIIIIIQ'),
    ('codigo inexistente','zzzzzzzzzzzzzzzzzzzzzQ'),('malformado curto','abc'),('malformado ultimo caractere','resAAAAAAAAAAAAAAAAAAB'),
    ('malformado caminho','../../etc/passwd'),('malformado com %','resAAAAAAAAAAAAAAAAA%Q'),('vazio',''),('nulo',null)) t(n,c);
do $$
declare probe record;
begin
  for probe in select * from (values
      ('le placas','select public_code from public.nfc_plates limit 1'),
      ('le configuracoes','select destination_url from public.nfc_plate_configurations limit 1'),
      ('le bloqueios','select applied_reason from public.nfc_security_blocks limit 1'),
      ('le hosts publicos','select host from nfc_private.public_hosts limit 1'),
      ('executa validador','select nfc_private.is_https_destination(''https://a.example.com/'')'),
      ('executa helper administrativo','select nfc_private.destination_has_open_block(''2a000000-0000-4000-8000-000000000001'',''https://shop.example.com/shared'')'),
      ('ativa placas','select nfc_private.activate_plate(''4a000000-0000-4000-8000-000000000002'',''PREPARED'',1,''res-x'')'),
      ('publica','select public.nfc_configure_plate_direct(''4a000000-0000-4000-8000-000000000001'',1,''res-y'',''https://a.example.com/'')'),
      ('bloqueia','select public.nfc_block_plate(''4a000000-0000-4000-8000-000000000001'',''res-z'',''Motivo valido aqui'')'),
      ('grava','update public.nfc_plates set status = ''INACTIVE''')) t(n, q)
  loop
    begin
      execute probe.q;
      insert into res values ('negacao: ' || probe.n, '"OK"');
    exception when others then
      insert into res values ('negacao: ' || probe.n, to_jsonb(sqlstate));
    end;
  end loop;
end $$;
reset role;

-- ===== Matriz de decisoes =====
select is((select v from res where n='valida'), '{"kind":"REDIRECT","url":"https://shop.example.com/r1?x=1"}'::jsonb,'ACTIVE valida: REDIRECT com o destino exato');
select is((select v from res where n=t.n), '{"kind":"UNAVAILABLE"}'::jsonb,'Indisponivel (identico): '||t.n)
  from unnest(array['PREPARED','INACTIVE','ACTIVE sem configuracao','placa bloqueada','destino bloqueado na organizacao','destino legado invalido (H8)',
    'codigo inexistente','malformado curto','malformado ultimo caractere','malformado caminho','malformado com %','vazio','nulo']) t(n);
select is((select v from res where n='mesma URL em B'), '{"kind":"REDIRECT","url":"https://shop.example.com/shared"}'::jsonb,'Bloqueio de A nao afeta a mesma URL em B');
select is((select v->>'kind' from res where n='host publico nao configurado'),'REDIRECT','Sem host publico configurado: destino nao e afetado');
select is((select v from res where n='negacao: '||t.n), '"42501"'::jsonb,'Executor nao '||t.n)
  from unnest(array['le placas','le configuracoes','le bloqueios','le hosts publicos','executa validador','executa helper administrativo',
    'ativa placas','publica','bloqueia','grava']) t(n);

-- ===== Consistencia com os helpers administrativos (mesmas condicoes) =====
set local request.jwt.claims = '{"sub":"1a000000-0000-4000-8000-000000000003","role":"authenticated"}';
grant nfc_lifecycle_owner to postgres with inherit false, set true;
grant select, insert on res to nfc_lifecycle_owner;
set local role nfc_lifecycle_owner;
insert into res values
  ('helper placa', to_jsonb(nfc_private.plate_has_open_block('4a000000-0000-4000-8000-000000000005') and not nfc_private.plate_has_open_block('4a000000-0000-4000-8000-000000000001'))),
  ('helper destino', to_jsonb(nfc_private.destination_has_open_block('2a000000-0000-4000-8000-000000000001','https://shop.example.com/shared')
    and not nfc_private.destination_has_open_block('2a000000-0000-4000-8000-000000000002','https://shop.example.com/shared')));
reset role;
select is((select v from res where n='helper placa'),'true'::jsonb,'Helper de placa concorda com o resolver: R5 bloqueada, R1 livre');
select is((select v from res where n='helper destino'),'true'::jsonb,'Helper de destino concorda com o resolver: A bloqueado, B livre');
set local role authenticated;
select is((public.nfc_unblock_plate('4a000000-0000-4000-8000-000000000005',(select b.id from public.nfc_security_blocks b where b.plate_id='4a000000-0000-4000-8000-000000000005' and b.released_at is null),
  'res-ubk-5','Analise concluida sem risco'))->>'outcome','COMMITTED','R5 desbloqueada');
select is((public.nfc_unblock_destination('2a000000-0000-4000-8000-000000000001',(select b.id from public.nfc_security_blocks b where b.organization_id='2a000000-0000-4000-8000-000000000001'
  and b.target_type='DESTINATION' and b.released_at is null),'res-dub-6','Analise concluida sem risco'))->>'outcome','COMMITTED','Destino de A desbloqueado');
reset role;
set local role nfc_resolver_executor;
insert into res values ('apos desbloqueio de placa', nfc_private.resolve_plate('resEEEEEEEEEEEEEEEEEEQ')),
  ('apos desbloqueio de destino', nfc_private.resolve_plate('resFFFFFFFFFFFFFFFFFFQ'));
reset role;
select is((select v->>'kind' from res where n='apos desbloqueio de placa'),'REDIRECT','Desbloqueio de placa: REDIRECT');
select is((select v->>'kind' from res where n='apos desbloqueio de destino'),'REDIRECT','Desbloqueio de destino: REDIRECT');

-- ===== H7: host publico ficticio (somente nesta transacao de teste) =====
insert into nfc_private.public_hosts(host) values ('nfc-resolver.example.org');
set local role nfc_resolver_executor;
insert into res values ('host publico configurado', nfc_private.resolve_plate('resIIIIIIIIIIIIIIIIIIQ')),
  ('outro destino com host configurado', nfc_private.resolve_plate('resAAAAAAAAAAAAAAAAAAQ'));
reset role;
select is((select v from res where n='host publico configurado'), '{"kind":"UNAVAILABLE"}'::jsonb,'Destino em host publico configurado: indisponivel na resolucao');
select is((select v->>'kind' from res where n='outro destino com host configurado'),'REDIRECT','Outros destinos nao sao afetados');
set local role authenticated;
select throws_ok($$select public.nfc_configure_plate_direct('4a000000-0000-4000-8000-000000000001',1,'res-h7-1','https://nfc-resolver.example.org/p/x')$$,'22023',null,
  'Publicacao recusa destino em host publico');
select is((public.nfc_configure_plate_direct('4a000000-0000-4000-8000-000000000001',1,'res-h7-2','https://sub.nfc-resolver.example.org/p/x'))->>'outcome','COMMITTED',
  'Comparacao exata: subdominio nao e inferido');
select is((public.nfc_configure_plate_direct('4a000000-0000-4000-8000-000000000002',1,'res-h7-3','https://shop.example.com/r2b'))->>'outcome','COMMITTED','R2 com destino comum');
reset role;
-- Ativacao: destino vigente em host publico e configuracao inutilizavel (PT422). Fixture: aponta R2 para o host.
insert into public.nfc_plate_configurations(id,organization_id,plate_id,revision,mode,destination_url,idempotency_key,request_hash,created_by) values
('5a000000-0000-4000-8000-000000000020','2a000000-0000-4000-8000-000000000001','4a000000-0000-4000-8000-000000000002',3,'DIRECT','https://nfc-resolver.example.org/p/y','res-h7-4',repeat('b',64),'1a000000-0000-4000-8000-000000000003');
update public.nfc_plates set configuration_revision=3, current_configuration_id='5a000000-0000-4000-8000-000000000020' where id='4a000000-0000-4000-8000-000000000002';
set local role authenticated;
select throws_ok($$select public.nfc_activate_plate('4a000000-0000-4000-8000-000000000002','PREPARED',3,'res-h7-act')$$,'PT422',null,'Ativacao recusa destino em host publico');
reset role;
select throws_ok($$insert into nfc_private.public_hosts(host) values ('Nfc.Example.org')$$,'23514',null,'Host publico precisa estar na forma canonica');
select throws_ok($$insert into nfc_private.public_hosts(host) values ('nfc-resolver.example.org')$$,'23505',null,'Host publico unico');

-- ===== H8: contrato do validador (diferencial completo no harness) =====
select ok(not nfc_private.is_https_destination(u),'Sufixo reservado recusado: '||u)
  from unnest(array['https://loja.test/','https://a.example/','https://x.alt/','https://1.0.0.127.in-addr.arpa/']) u;
select ok(nfc_private.is_https_destination(u),'Rotulo intermediario permitido: '||u)
  from unnest(array['https://test.loja.com.br/','https://example.com/','https://alt.example.org/','https://arpa.shop.com/']) u;
select ok((select digest from executor_credential_guard) =
  (select md5(coalesce(rolpassword, '')) from pg_authid where rolname='nfc_resolver_executor'),
  'Credencial operacional do executor preservada sem exposicao');
select * from finish();
rollback;
