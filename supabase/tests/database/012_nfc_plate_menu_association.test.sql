-- SOMENTE LOCAL. Incremento 08B: associacao placa x menu (modo MENU administrativo ate o 08C). Fixtures e rollback.
begin isolation level serializable;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- M2.1: foto de perfil obrigatoria em NOVAS publicacoes. FIXTURE DE TESTE (desfeita pelo rollback deste arquivo):
-- todo menu criado aqui recebe uma foto valida da propria empresa, para que os cenarios do 08A-08D continuem
-- focados no que testam (base de identidade = 1). Foto obrigatoria e snapshots: 019_nfc_menu_identity_publication.
create function pg_temp.m21_give_photo() returns trigger language plpgsql security definer set search_path = '' as $f$
declare asset uuid := gen_random_uuid();
begin
  insert into public.nfc_identity_assets(id, organization_id, master_object, content_sha256, format, width, height, created_by)
  values (asset, new.organization_id, new.organization_id::text || '/' || asset::text || '/master.webp', repeat('f', 64), 'webp', 512, 512, new.created_by);
  update public.nfc_menus m set profile_asset_id = asset, profile_focus_x = 0.5, profile_focus_y = 0.5, profile_zoom = 1 where m.id = new.id;
  return null;
end $f$;
create trigger m21_fixture_photo after insert on public.nfc_menus for each row execute function pg_temp.m21_give_photo();


-- Usuarios: 1 CLIENTE A, 2 CLIENTE B, 3 ADMIN sem vinculo, 4 sem vinculo.
insert into auth.users(id) values
('1b000000-0000-4000-8000-000000000001'), ('1b000000-0000-4000-8000-000000000002'),
('1b000000-0000-4000-8000-000000000003'), ('1b000000-0000-4000-8000-000000000004');
insert into public.organizations(id,name) values
('2b000000-0000-4000-8000-000000000001','TESTE PLACA MENU A'), ('2b000000-0000-4000-8000-000000000002','TESTE PLACA MENU B');
insert into public.organization_members(organization_id,user_id) values
('2b000000-0000-4000-8000-000000000001','1b000000-0000-4000-8000-000000000001'),
('2b000000-0000-4000-8000-000000000002','1b000000-0000-4000-8000-000000000002');
insert into public.user_global_roles(user_id,role) values ('1b000000-0000-4000-8000-000000000003','ADMIN_ADSCOM');
insert into public.locations(id,organization_id,name) values
('3b000000-0000-4000-8000-000000000001','2b000000-0000-4000-8000-000000000001','Unidade A1'),
('3b000000-0000-4000-8000-000000000002','2b000000-0000-4000-8000-000000000001','Unidade A2');
-- P1/P2 PREPARED em unidades diferentes, P3 ACTIVE (DIRECT), P4 INACTIVE, PB PREPARED em B.
insert into public.nfc_plates(id,organization_id,location_id,public_code,status,created_by) values
('4b000000-0000-4000-8000-000000000001','2b000000-0000-4000-8000-000000000001','3b000000-0000-4000-8000-000000000001','mnuAAAAAAAAAAAAAAAAAAQ','PREPARED','1b000000-0000-4000-8000-000000000003'),
('4b000000-0000-4000-8000-000000000002','2b000000-0000-4000-8000-000000000001','3b000000-0000-4000-8000-000000000002','mnuBBBBBBBBBBBBBBBBBBQ','PREPARED','1b000000-0000-4000-8000-000000000003'),
('4b000000-0000-4000-8000-000000000003','2b000000-0000-4000-8000-000000000001',null,'mnuCCCCCCCCCCCCCCCCCCQ','ACTIVE','1b000000-0000-4000-8000-000000000003'),
('4b000000-0000-4000-8000-000000000004','2b000000-0000-4000-8000-000000000001',null,'mnuDDDDDDDDDDDDDDDDDDQ','INACTIVE','1b000000-0000-4000-8000-000000000003'),
('4b000000-0000-4000-8000-000000000005','2b000000-0000-4000-8000-000000000002',null,'mnuEEEEEEEEEEEEEEEEEEQ','PREPARED','1b000000-0000-4000-8000-000000000003'),
('4b000000-0000-4000-8000-000000000006','2b000000-0000-4000-8000-000000000001',null,'mnuFFFFFFFFFFFFFFFFFFQ','PREPARED','1b000000-0000-4000-8000-000000000003');
-- P3 ACTIVE com configuracao DIRECT vigente (fixture do proprietario, como nos incrementos anteriores).
insert into public.nfc_plate_configurations(id,organization_id,plate_id,revision,mode,destination_url,idempotency_key,request_hash,created_by) values
('5b000000-0000-4000-8000-000000000003','2b000000-0000-4000-8000-000000000001','4b000000-0000-4000-8000-000000000003',1,'DIRECT','https://ativa.example.com/','pm-fix-3',repeat('a',64),'1b000000-0000-4000-8000-000000000003');
update public.nfc_plates set configuration_revision=1, current_configuration_id='5b000000-0000-4000-8000-000000000003' where id='4b000000-0000-4000-8000-000000000003';

create temp table mn(n text primary key, id uuid) on commit drop;
grant select, insert on mn to authenticated;
-- Estado observado antes de cada repeticao (comparado depois, na mesma transacao).
create temp table snap(n text primary key, v text) on commit drop;
grant select, insert on snap to authenticated;

-- ===== Catalogo =====
select ok((select bool_and(conname is not null) from (values ('nfc_plate_configurations_mode_target_check'),('nfc_plate_configurations_menu_fkey'),
  ('nfc_plate_configurations_mode_check'),('nfc_menus_scope_revision_check'),('nfc_menu_publications_scope_revision_check')) v(c)
  left join pg_constraint k on k.conname = v.c),'Restricoes do 08B existem');
select is((select pg_get_constraintdef(oid) from pg_constraint where conname='nfc_plate_configurations_menu_fkey'),
  'FOREIGN KEY (organization_id, menu_id) REFERENCES nfc_menus(organization_id, id) ON DELETE RESTRICT','FK composta placa/menu pela empresa');
select ok(to_regprocedure('public.nfc_publish_menu(uuid,bigint,bigint,text)') is null
  and to_regprocedure('nfc_private.publish_menu(uuid,bigint,bigint,text)') is null,'Assinatura de publicacao sem alcance removida');
select ok(has_function_privilege('authenticated','public.nfc_configure_plate_menu(uuid,bigint,uuid,text)','EXECUTE')
  and not has_function_privilege('anon','public.nfc_configure_plate_menu(uuid,bigint,uuid,text)','EXECUTE')
  and not has_function_privilege('service_role','public.nfc_configure_plate_menu(uuid,bigint,uuid,text)','EXECUTE'),'Somente authenticated executa a associacao');
select ok((select not prosecdef and proconfig @> array['default_transaction_isolation=serializable','search_path=""']
  from pg_proc where oid='public.nfc_configure_plate_menu(uuid,bigint,uuid,text)'::regprocedure),'Wrapper INVOKER SERIALIZABLE');
select ok((select prosecdef and pg_get_userbyid(proowner)='nfc_configuration_owner' and proconfig @> array['search_path=""']
  from pg_proc where oid='nfc_private.configure_plate_menu(uuid,bigint,uuid,text)'::regprocedure),'Corpo DEFINER do dono de configuracao');
select ok((select prosecdef and pg_get_userbyid(proowner)='nfc_menu_owner'
  from pg_proc where oid='nfc_private.publish_menu(uuid,bigint,bigint,bigint,bigint,bigint,text)'::regprocedure),'Publicacao continua do nfc_menu_owner');
select ok(not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
  where p.proname in ('nfc_configure_plate_menu','configure_plate_menu','guard_plate_menu_published','publish_menu','nfc_publish_menu')
    and a.grantee = 0 and a.privilege_type = 'EXECUTE'),'PUBLIC sem EXECUTE nas rotinas do 08B');
select ok(not has_function_privilege('authenticated','nfc_private.guard_plate_menu_published()','EXECUTE'),'Guarda nao executavel diretamente');
-- N5: dono de configuracao com acesso MINIMO a nfc_menus.
select ok(has_column_privilege('nfc_configuration_owner','public.nfc_menus',c,'SELECT'),'Dono de configuracao le nfc_menus.'||c)
  from unnest(array['id','organization_id','current_publication_id','publication_revision','scope_revision']) c;
select ok(not has_column_privilege('nfc_configuration_owner','public.nfc_menus',c,'SELECT'),'Dono de configuracao NAO le nfc_menus.'||c)
  from unnest(array['display_name','description','theme','draft_revision','creation_idempotency_key','created_by','updated_by','draft_updated_by']) c;
select ok(has_column_privilege('nfc_configuration_owner','public.nfc_menus','scope_revision','UPDATE')
  and not has_column_privilege('nfc_configuration_owner','public.nfc_menus','current_publication_id','UPDATE')
  and not has_column_privilege('nfc_configuration_owner','public.nfc_menus','draft_revision','UPDATE')
  and not has_column_privilege('nfc_configuration_owner','public.nfc_menus','organization_id','UPDATE')
  and not has_table_privilege('nfc_configuration_owner','public.nfc_menus','INSERT,DELETE,TRUNCATE'),'Dono de configuracao altera somente scope_revision');
-- Separacao: o dono de menus segue sem placas/configuracoes. Desde o 08C o DONO do resolver le colunas minimas de menus
-- (013); o executor e anon continuam sem acesso.
select ok(not has_table_privilege('nfc_menu_owner',t,'SELECT,INSERT,UPDATE,DELETE') and not has_any_column_privilege('nfc_menu_owner',t,'SELECT,INSERT,UPDATE'),
  'nfc_menu_owner sem acesso a '||t) from unnest(array['public.nfc_plates','public.nfc_plate_configurations']) t;
select ok(not has_any_column_privilege(r,'public.nfc_menus','SELECT') and not has_column_privilege(r,'public.nfc_plate_configurations','menu_id','SELECT'),
  r||' sem acesso a menus nem a menu_id') from unnest(array['nfc_resolver_executor','anon']) r;
-- Desde o 08C o dono do ciclo de vida le colunas minimas de menus (C4/C9, ver 013), sem nunca alterar menus.
select ok(not has_any_column_privilege('nfc_lifecycle_owner','public.nfc_menus','UPDATE,INSERT'),'nfc_lifecycle_owner nao altera menus');
select ok(has_function_privilege('nfc_configuration_owner','nfc_private.is_menu_text(text,integer)','EXECUTE')
  and not has_function_privilege('authenticated','nfc_private.is_menu_text(text,integer)','EXECUTE'),'Regra de texto: dono de configuracao (CHECK), nao authenticated');
select ok(not has_any_column_privilege('authenticated','public.nfc_menus','UPDATE,INSERT')
  and not has_any_column_privilege('authenticated','public.nfc_plate_configurations','INSERT,UPDATE'),'authenticated sem escrita direta');

-- ===== Estrutura (proprietario): exclusividade, integridade por empresa e barreira N1 =====
reset role;
-- Menus de fixture criados pelas proprias funcoes (ADMIN): M1, M2 publicados; M3 nao publicado; MB publicado em B.
set local request.jwt.claims = '{"sub":"1b000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
insert into mn select n, ((public.nfc_create_menu(o::uuid, 'pm-create-'||n))->'menu'->>'id')::uuid from (values
  ('M1','2b000000-0000-4000-8000-000000000001'),('M2','2b000000-0000-4000-8000-000000000001'),
  ('M3','2b000000-0000-4000-8000-000000000001'),('MB','2b000000-0000-4000-8000-000000000002')) t(n,o);
select is((public.nfc_save_menu_draft(id,1,jsonb_build_object('displayName','Menu '||n,'description',null,'theme','LIGHT','buttons',
  jsonb_build_array(jsonb_build_object('position',1,'type','WEBSITE','title','Site','destinationUrl','https://'||lower(n)||'.example.com/','visible',true)))))
  ->'menu'->>'draftRevision','2','Rascunho de '||n) from mn order by n;
select is((public.nfc_publish_menu(id,2,0,0,1,0,'pm-pub-'||n))->>'outcome','COMMITTED','Publicacao inicial de '||n) from mn where n<>'M3' order by n;
reset role;
select ok((select bool_and(scope_revision=0) from public.nfc_menus where id in (select id from mn)),'Alcance inicial zero');

select throws_ok(format($$insert into public.nfc_plate_configurations(organization_id,plate_id,revision,mode,destination_url,menu_id,idempotency_key,request_hash,created_by)
  values ('2b000000-0000-4000-8000-000000000001','4b000000-0000-4000-8000-000000000001',9,%L,%L,%L,'pm-st-'||md5(%L),repeat('a',64),'1b000000-0000-4000-8000-000000000003')$$,
  m,u,(select id from mn where n=k),d),'23514',null,'Configuracao recusada: '||d) from (values
  ('MENU','https://x.example.com/','M1','MENU com URL'),('DIRECT','https://x.example.com/','M1','DIRECT com menu'),
  ('MENU',null,null,'MENU sem menu'),('DIRECT',null,null,'DIRECT sem URL'),('LINK','https://x.example.com/',null,'modo desconhecido')) t(m,u,k,d);
select throws_ok(format($$insert into public.nfc_plate_configurations(organization_id,plate_id,revision,mode,menu_id,idempotency_key,request_hash,created_by)
  values ('2b000000-0000-4000-8000-000000000001','4b000000-0000-4000-8000-000000000001',9,'MENU',%L,'pm-st-x',repeat('a',64),'1b000000-0000-4000-8000-000000000003')$$,
  (select id from mn where n='MB')),'23503',null,'Placa de A nao aponta para menu de B (FK composta)');
-- Invariante estrutural (08C substitui a barreira N1): ACTIVE + MENU somente com menu publicado, mesmo em DML direto.
savepoint n1;
insert into public.nfc_plate_configurations(id,organization_id,plate_id,revision,mode,menu_id,idempotency_key,request_hash,created_by)
select '5b000000-0000-4000-8000-000000000099','2b000000-0000-4000-8000-000000000001','4b000000-0000-4000-8000-000000000003',2,'MENU',id,'pm-st-n1',repeat('a',64),'1b000000-0000-4000-8000-000000000003'
from mn where n='M3';
select throws_ok($$update public.nfc_plates set configuration_revision=2, current_configuration_id='5b000000-0000-4000-8000-000000000099'
  where id='4b000000-0000-4000-8000-000000000003'$$,'23514',null,'Ponteiro de placa ACTIVE para menu NAO publicado recusado mesmo ao proprietario');
rollback to savepoint n1;

-- ===== ADMIN: associar, compartilhar, trocar, desassociar =====
set local request.jwt.claims = '{"sub":"1b000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000001',0,(select id from mn where n='M1'),'pm-a1'))->>'outcome','COMMITTED','Admin associa P1 (PREPARED) ao M1');
select is((public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000001',0,(select id from mn where n='M1'),'pm-a1'))->>'outcome','IDEMPOTENT_REPLAY','Mesma chave: replay');
select is((select scope_revision::int from public.nfc_menus where id=(select id from mn where n='M1')),1,'Associacao incrementa o alcance uma vez (replay nao)');
select is((select (c.revision, c.mode, c.destination_url is null, c.menu_id=(select id from mn where n='M1'), c.location_id, p.configuration_revision)::text
  from public.nfc_plates p join public.nfc_plate_configurations c on c.id=p.current_configuration_id where p.id='4b000000-0000-4000-8000-000000000001'),
  '(1,MENU,t,t,3b000000-0000-4000-8000-000000000001,1)','Configuracao MENU imutavel com unidade historica e ponteiro');
select throws_ok($$select public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000001',0,(select id from mn where n='M2'),'pm-a1')$$,'23505',null,'Mesma chave, outro menu: conflito');
select throws_ok($$select public.nfc_configure_plate_direct('4b000000-0000-4000-8000-000000000001',0,'pm-a1','https://x.example.com/')$$,'23505',null,'Chave de MENU reutilizada em DIRECT: conflito');
select throws_ok($$select public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000001',0,(select id from mn where n='M2'),'pm-a1-stale')$$,'PT409',null,'Base desatualizada: PT409');
select throws_ok($$select public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000001',1,(select id from mn where n='M3'),'pm-a1-m3')$$,'PT422',null,'Menu nao publicado: PT422 (N2)');
select throws_ok($$select public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000001',1,(select id from mn where n='MB'),'pm-a1-mb')$$,'42501',null,'Menu de outra empresa: negacao uniforme');
select throws_ok($$select public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000001',1,'4b000000-0000-4000-8000-0000000000ff','pm-a1-nx')$$,'42501',null,'Menu inexistente: negacao uniforme');
select throws_ok($$select public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000003',1,(select id from mn where n='M3'),'pm-a3')$$,'PT422',null,'Placa ACTIVE: menu nao publicado recusado (PT422)');
select throws_ok($$select public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000001',1,(select id from mn where n='M1'),'chave invalida')$$,'22023',null,'Chave malformada');
-- Compartilhamento entre unidades (Q2) e placa INACTIVE.
select is((public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000002',0,(select id from mn where n='M1'),'pm-a2'))->'current'->>'mode','MENU','P2 (outra unidade) compartilha M1');
select is((public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000004',0,(select id from mn where n='M1'),'pm-a4'))->'current'->>'mode','MENU','P4 INACTIVE recebe M1');
select is((select scope_revision::int from public.nfc_menus where id=(select id from mn where n='M1')),3,'Alcance de M1 = 3 associacoes');
-- Troca atomica M1 -> M2: os dois alcances mudam juntos.
select is((public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000001',1,(select id from mn where n='M2'),'pm-a1-m2'))->'plate'->>'configurationRevision','2','Troca P1 para M2');
select is((select string_agg(n||'='||scope_revision, ',' order by n) from public.nfc_menus m join mn using (id) where n in ('M1','M2')),'M1=4,M2=1','Troca incrementa os dois menus');
select is((public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000001',2,(select id from mn where n='M2'),'pm-a1-m2b'))->'plate'->>'configurationRevision','3','Mesmo menu: nova revisao');
select is((select scope_revision::int from public.nfc_menus where id=(select id from mn where n='M2')),1,'Mesmo menu nao altera o alcance');
-- Desassociar = DIRECT (N4); assinatura v1 preservada.
select is((public.nfc_configure_plate_direct('4b000000-0000-4000-8000-000000000002',1,'pm-d2','https://direto.example.com/'))->'current'->>'mode','DIRECT','P2 desassociada (DIRECT)');
select is((select scope_revision::int from public.nfc_menus where id=(select id from mn where n='M1')),5,'Desassociacao incrementa o alcance');
select is((public.nfc_configure_plate_direct('4b000000-0000-4000-8000-000000000002',1,'pm-d2','https://direto.example.com/'))->>'outcome','IDEMPOTENT_REPLAY','Replay DIRECT');
select is((select scope_revision::int from public.nfc_menus where id=(select id from mn where n='M1')),5,'Replay DIRECT nao altera o alcance');
select is((select request_hash from public.nfc_plate_configurations where idempotency_key='pm-d2'),
  encode(sha256(convert_to(concat_ws(chr(10),'nfc-plate-configuration-v1','1b000000-0000-4000-8000-000000000003','2b000000-0000-4000-8000-000000000001',
    '4b000000-0000-4000-8000-000000000002','1','pm-d2','DIRECT','https://direto.example.com/'),'UTF8')),'hex'),'DIRECT mantem a assinatura de idempotencia v1');
select throws_ok($$select public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000002',2,(select id from mn where n='M1'),'pm-d2')$$,'23505',null,'Chave de DIRECT reutilizada em MENU: conflito');
select is((select string_agg(p.public_code, ',' order by p.public_code) from public.nfc_plates p join public.nfc_plate_configurations c on c.id=p.current_configuration_id
  where c.menu_id=(select id from mn where n='M1')),'mnuDDDDDDDDDDDDDDDDDDQ','Alcance derivado da configuracao vigente (sem tabela paralela)');

-- Ativacao/reativacao em MENU: contrato do 08C em 013_nfc_menu_public_resolver.test.sql.
select is((public.nfc_activate_plate('4b000000-0000-4000-8000-000000000002','PREPARED',2,'pm-act-2'))->>'outcome','COMMITTED','Placa desassociada (DIRECT) ativa normalmente');
-- ACTIVE: troca para menu nao publicado recusada (PT422); troca valida coberta no 013.
select throws_ok($$select public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000002',2,(select id from mn where n='M3'),'pm-a2-back')$$,'PT422',null,'Placa ACTIVE nao vai para menu nao publicado');

-- ===== Publicacao confirma o alcance (N3) =====
select is((public.nfc_save_menu_draft((select id from mn where n='M1'),2,jsonb_build_object('displayName','Menu M1 v2','description',null,'theme','LIGHT','buttons',
  jsonb_build_array(jsonb_build_object('position',1,'type','WEBSITE','title','Site','destinationUrl','https://m1.example.com/v2','visible',true)))))->'menu'->>'draftRevision','3','M1 editado');
select throws_ok($$select public.nfc_publish_menu((select id from mn where n='M1'),3,1,0,1,0,'pm-pub-stale')$$,'PT409',null,'Alcance desatualizado (0 x 5): PT409');
-- Alcance lido, depois nova associacao antes da confirmacao: a confirmacao antiga falha.
select is((public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000001',3,(select id from mn where n='M1'),'pm-a1-back'))->>'outcome','COMMITTED','P1 volta para M1 entre revisao e confirmacao');
select throws_ok($$select public.nfc_publish_menu((select id from mn where n='M1'),3,1,5,1,0,'pm-pub-5')$$,'PT409',null,'Associacao apos a revisao invalida a confirmacao');
select is((public.nfc_publish_menu((select id from mn where n='M1'),3,1,6,1,0,'pm-pub-6'))->'current'->>'scopeRevision','6','Publicacao com alcance atual registra o alcance confirmado');
select is((public.nfc_publish_menu((select id from mn where n='M1'),3,1,6,1,0,'pm-pub-6'))->>'outcome','IDEMPOTENT_REPLAY','Replay da publicacao');
select throws_ok($$select public.nfc_publish_menu((select id from mn where n='M1'),3,1,5,1,0,'pm-pub-6')$$,'23505',null,'Mesma chave com outro alcance: conflito');
select is((select scope_revision::int from public.nfc_menu_publications where idempotency_key='pm-pub-6'),6,'Alcance confirmado gravado na publicacao imutavel');

-- ===== Repeticao antiga de DIRECT com a placa atualmente em MENU (revisao final do 08B) =====
select is((public.nfc_configure_plate_direct('4b000000-0000-4000-8000-000000000006',0,'pm-p6-direct','https://p6.example.com/'))->>'outcome','COMMITTED','P6: DIRECT concluido');
select is((public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000006',1,(select id from mn where n='M2'),'pm-p6-menu'))->'current'->>'mode','MENU','P6 depois passa a MENU (M2)');
-- Retrato completo: placa, configuracoes, alcance e revisoes de M1/M2, publicacoes e historico de transicoes.
insert into snap values ('estado', (select concat_ws('|',
  (select (status, configuration_revision, current_configuration_id, lifecycle_revision)::text from public.nfc_plates where id='4b000000-0000-4000-8000-000000000006'),
  (select count(*) from public.nfc_plate_configurations where plate_id='4b000000-0000-4000-8000-000000000006'),
  (select string_agg((scope_revision, draft_revision, publication_revision, current_publication_id)::text, ',' order by id) from public.nfc_menus where id in (select id from mn)),
  (select count(*) from public.nfc_menu_publications where organization_id='2b000000-0000-4000-8000-000000000001'),
  (select count(*) from public.nfc_plate_status_transitions where plate_id='4b000000-0000-4000-8000-000000000006'))));
create temp table replay on commit drop as
  select public.nfc_configure_plate_direct('4b000000-0000-4000-8000-000000000006',0,'pm-p6-direct','https://p6.example.com/') r;
select is((select r->>'outcome' from replay),'IDEMPOTENT_REPLAY','Repeticao do DIRECT antigo e reconhecida');
select is((select (r->>'configurationId') = (select id::text from public.nfc_plate_configurations where idempotency_key='pm-p6-direct') from replay),true,
  'Resposta identifica a configuracao DIRECT original');
select is((select (r->'current'->>'mode', r->'current'->>'destinationUrl', (r->'current'->>'menuId')=(select id::text from mn where n='M2'), r->'plate'->>'configurationRevision')::text from replay),
  '(MENU,,t,2)','Resposta informa a configuracao ATUAL (MENU), sem reativar a antiga');
select is((select concat_ws('|',
  (select (status, configuration_revision, current_configuration_id, lifecycle_revision)::text from public.nfc_plates where id='4b000000-0000-4000-8000-000000000006'),
  (select count(*) from public.nfc_plate_configurations where plate_id='4b000000-0000-4000-8000-000000000006'),
  (select string_agg((scope_revision, draft_revision, publication_revision, current_publication_id)::text, ',' order by id) from public.nfc_menus where id in (select id from mn)),
  (select count(*) from public.nfc_menu_publications where organization_id='2b000000-0000-4000-8000-000000000001'),
  (select count(*) from public.nfc_plate_status_transitions where plate_id='4b000000-0000-4000-8000-000000000006'))),
  (select v from snap where n='estado'),'Repeticao nao altera placa, configuracoes, alcance, revisoes, publicacoes nem historico');

-- ===== PT409 de alcance nao cria publicacao nem move o ponteiro =====
insert into snap values ('pub', (select concat_ws('|', (select (scope_revision, draft_revision, publication_revision, current_publication_id)::text
  from public.nfc_menus where id=(select id from mn where n='M2')), (select count(*) from public.nfc_menu_publications where menu_id=(select id from mn where n='M2')))));
select throws_ok($$select public.nfc_publish_menu((select id from mn where n='M2'),2,1,0,1,0,'pm-pub-m2-stale')$$,'PT409',null,'M2 com alcance desatualizado: PT409');
select is((select concat_ws('|', (select (scope_revision, draft_revision, publication_revision, current_publication_id)::text
  from public.nfc_menus where id=(select id from mn where n='M2')), (select count(*) from public.nfc_menu_publications where menu_id=(select id from mn where n='M2')))),
  (select v from snap where n='pub'),'PT409: nenhuma publicacao criada e ponteiro intacto');
select is((select count(*)::int from public.nfc_menu_publications where idempotency_key='pm-pub-m2-stale'),0,'Chave da tentativa recusada nao fica registrada');

-- ===== CLIENTE A, CLIENTE B, sem vinculo e anonimo =====
set local request.jwt.claims = '{"sub":"1b000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$select public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000003',1,(select id from mn where n='M3'),'pm-c-3')$$,'PT422',null,'CLIENTE em placa ACTIVE propria: menu nao publicado (PT422)');
select throws_ok($$select public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000001',4,(select id from mn where n='M1'),'pm-c-1')$$,'42501',null,'CLIENTE nao configura MENU em placa PREPARED propria');
select is((public.nfc_configure_plate_direct('4b000000-0000-4000-8000-000000000003',1,'pm-c-direct','https://ativa.example.com/novo'))->'current'->>'revision','2','CLIENTE segue configurando DIRECT em placa ACTIVE');
select is((select count(*)::int from public.nfc_plate_configurations where organization_id='2b000000-0000-4000-8000-000000000001' and menu_id is not null),7,'CLIENTE A le o menu_id das configuracoes de A');
select is((select scope_revision::int from public.nfc_menus where id=(select id from mn where n='M1')),6,'CLIENTE A le o alcance (para a futura confirmacao)');
select throws_ok($$update public.nfc_menus set scope_revision=99 where id=(select id from mn where n='M1')$$,'42501',null,'CLIENTE nao altera o alcance');
select throws_ok($$insert into public.nfc_plate_configurations(organization_id,plate_id,revision,mode,menu_id,idempotency_key,request_hash,created_by)
  values ('2b000000-0000-4000-8000-000000000001','4b000000-0000-4000-8000-000000000001',9,'MENU',(select id from mn where n='M1'),'pm-c-ins',repeat('a',64),'1b000000-0000-4000-8000-000000000001')$$,'42501',null,'CLIENTE sem INSERT direto de configuracao');
set local request.jwt.claims = '{"sub":"1b000000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok($$update public.nfc_menus set scope_revision=99 where id=(select id from mn where n='M1')$$,'42501',null,'Nem ADMIN altera o alcance diretamente');
set local request.jwt.claims = '{"sub":"1b000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000005',0,(select id from mn where n='MB'),'pm-b-5')$$,'42501',null,'CLIENTE B nao configura MENU');
select is((select count(*)::int from public.nfc_plate_configurations where organization_id='2b000000-0000-4000-8000-000000000001'),0,'CLIENTE B nao le configuracoes de A');
set local request.jwt.claims = '{"sub":"1b000000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok($$select public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000005',0,(select id from mn where n='MB'),'pm-n-5')$$,'42501',null,'Sem vinculo nao configura MENU');
reset role;
set local role anon;
select throws_ok($$select public.nfc_configure_plate_menu('4b000000-0000-4000-8000-000000000005',0,'4b000000-0000-4000-8000-000000000005','pm-anon')$$,'42501',null,'Anonimo nao executa');
reset role;
-- Mesmo o proprietario nao faz o alcance regredir (guarda do menu).
select throws_ok($$update public.nfc_menus set scope_revision=scope_revision-1 where id=(select id from mn where n='M1')$$,'23514',null,'Alcance nao regride');

-- ===== Resolver: DIRECT preservado (MENU publico coberto no 013) =====
create temp table res(n text primary key, v jsonb) on commit drop;
grant select, insert on res to nfc_resolver_executor;
grant nfc_resolver_executor to postgres with inherit false, set true;
set local role nfc_resolver_executor;
insert into res values ('ACTIVE em DIRECT', nfc_private.resolve_plate('mnuCCCCCCCCCCCCCCCCCCQ')),
  ('ACTIVE desassociada', nfc_private.resolve_plate('mnuBBBBBBBBBBBBBBBBBBQ')), ('PREPARED em MENU', nfc_private.resolve_plate('mnuAAAAAAAAAAAAAAAAAAQ'));
reset role;
select is((select v from res where n='PREPARED em MENU'),'{"kind": "UNAVAILABLE"}'::jsonb,'Resolver: placa nao ativa em MENU indisponivel');
select is((select v from res where n='ACTIVE em DIRECT'),'{"kind": "REDIRECT", "url": "https://ativa.example.com/novo"}'::jsonb,'Resolver: DIRECT preservado');
select is((select v from res where n='ACTIVE desassociada'),'{"kind": "REDIRECT", "url": "https://direto.example.com/"}'::jsonb,'Resolver: placa desassociada redireciona');

select * from finish();
rollback;
