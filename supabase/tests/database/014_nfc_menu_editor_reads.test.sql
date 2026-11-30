-- SOMENTE LOCAL. Incremento 08D.1: leituras de seguranca do editor (rascunho + revisoes; alcance + placas).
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


-- Usuarios: 1 CLIENTE A, 2 CLIENTE B, 3 ADMIN sem vinculo, 4 sem vinculo, 5 outro CLIENTE A (revogado no fim).
insert into auth.users(id) values ('1d000000-0000-4000-8000-000000000001'), ('1d000000-0000-4000-8000-000000000002'),
  ('1d000000-0000-4000-8000-000000000003'), ('1d000000-0000-4000-8000-000000000004'), ('1d000000-0000-4000-8000-000000000005');
insert into public.organizations(id,name) values
('2d000000-0000-4000-8000-000000000001','TESTE EDITOR A'), ('2d000000-0000-4000-8000-000000000002','TESTE EDITOR B');
insert into public.organization_members(organization_id,user_id) values
('2d000000-0000-4000-8000-000000000001','1d000000-0000-4000-8000-000000000001'),
('2d000000-0000-4000-8000-000000000002','1d000000-0000-4000-8000-000000000002'),
('2d000000-0000-4000-8000-000000000001','1d000000-0000-4000-8000-000000000005');
insert into public.user_global_roles(user_id,role) values ('1d000000-0000-4000-8000-000000000003','ADMIN_ADSCOM');
insert into public.locations(id,organization_id,name) values ('3d000000-0000-4000-8000-000000000001','2d000000-0000-4000-8000-000000000001','Loja 1');
-- P1 PREPARED (sera ativada), P2 INACTIVE, P3 PREPARED (sera bloqueada), P4 DIRECT fora do alcance, PB em B.
insert into public.nfc_plates(id,organization_id,location_id,public_code,status,created_by) values
('4d000000-0000-4000-8000-000000000001','2d000000-0000-4000-8000-000000000001','3d000000-0000-4000-8000-000000000001','edtAAAAAAAAAAAAAAAAAAQ','PREPARED','1d000000-0000-4000-8000-000000000003'),
('4d000000-0000-4000-8000-000000000002','2d000000-0000-4000-8000-000000000001',null,'edtBBBBBBBBBBBBBBBBBBQ','INACTIVE','1d000000-0000-4000-8000-000000000003'),
('4d000000-0000-4000-8000-000000000003','2d000000-0000-4000-8000-000000000001',null,'edtCCCCCCCCCCCCCCCCCCQ','PREPARED','1d000000-0000-4000-8000-000000000003'),
('4d000000-0000-4000-8000-000000000004','2d000000-0000-4000-8000-000000000001',null,'edtDDDDDDDDDDDDDDDDDDQ','PREPARED','1d000000-0000-4000-8000-000000000003'),
('4d000000-0000-4000-8000-000000000005','2d000000-0000-4000-8000-000000000002',null,'edtEEEEEEEEEEEEEEEEEEQ','PREPARED','1d000000-0000-4000-8000-000000000003');
create temp table mn(n text primary key, id uuid) on commit drop;
grant select, insert on mn to authenticated;

-- ===== Catalogo =====
select ok((select bool_and(not prosecdef and provolatile='s' and proconfig @> array['search_path=""']) from pg_proc
  where oid in ('public.nfc_menu_draft_status(uuid)'::regprocedure,'public.nfc_menu_scope(uuid)'::regprocedure)),'Wrappers INVOKER, STABLE, search_path fixo');
select ok((select prosecdef and provolatile='s' and pg_get_userbyid(proowner)='nfc_menu_owner' and proconfig @> array['search_path=""']
  from pg_proc where oid='nfc_private.menu_draft_status(uuid)'::regprocedure),'Rascunho: DEFINER STABLE do dono dos menus');
select ok((select prosecdef and provolatile='s' and pg_get_userbyid(proowner)='nfc_configuration_owner' and proconfig @> array['search_path=""']
  from pg_proc where oid='nfc_private.menu_scope(uuid)'::regprocedure),'Alcance: DEFINER STABLE do dono de configuracao');
select ok(has_function_privilege('authenticated',f,'EXECUTE') and not has_function_privilege('anon',f,'EXECUTE')
  and not has_function_privilege('service_role',f,'EXECUTE') and not has_function_privilege('nfc_resolver_executor',f,'EXECUTE'),'Somente authenticated executa '||f)
  from unnest(array['public.nfc_menu_draft_status(uuid)','public.nfc_menu_scope(uuid)']) f;
select ok(not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
  where p.proname in ('nfc_menu_draft_status','nfc_menu_scope','menu_draft_status','menu_scope') and a.grantee = 0 and a.privilege_type = 'EXECUTE'),
  'PUBLIC sem EXECUTE nas leituras do 08D.1');
select ok(has_column_privilege('nfc_configuration_owner','public.nfc_security_blocks','plate_id','SELECT'),'Dono de configuracao le plate_id dos bloqueios');
select ok(not has_column_privilege(r,'public.nfc_security_blocks',c,'SELECT'),r||' NAO le '||c)
  from unnest(array['nfc_configuration_owner','nfc_menu_owner']) r,
       unnest(array['applied_reason','applied_by','applied_at','released_reason','released_by','apply_idempotency_key','apply_request_hash','id']) c;
select ok(not has_any_column_privilege(r,'public.nfc_security_blocks','INSERT,UPDATE') and not has_table_privilege(r,'public.nfc_security_blocks','DELETE'),
  r||' sem escrita em bloqueios') from unnest(array['nfc_configuration_owner','nfc_menu_owner']) r;
-- CLIENTE continua sem acesso direto a tabela de seguranca (policy de leitura somente ADMIN, inalterada).
select is((select string_agg(polname, ',' order by polname) from pg_policy where polrelid='public.nfc_security_blocks'::regclass
  and 'authenticated'::regrole = any(polroles)),'nfc_security_blocks_select_admin','Unica policy de authenticated em bloqueios: ADMIN');

-- ===== Fixtures pelas funcoes (ADMIN) =====
set local request.jwt.claims = '{"sub":"1d000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
insert into mn select n, ((public.nfc_create_menu(o::uuid,'edt-create-'||n))->'menu'->>'id')::uuid
  from (values ('MA','2d000000-0000-4000-8000-000000000001'),('MB','2d000000-0000-4000-8000-000000000002')) t(n,o);
select is((public.nfc_save_menu_draft((select id from mn where n='MA'),1,jsonb_build_object('displayName','Menu A','description','Desc','theme','DARK','buttons',
  jsonb_build_array(jsonb_build_object('position',1,'type','WEBSITE','title','Site','destinationUrl','https://ok.example.com/','visible',true),
    jsonb_build_object('position',2,'type','SCHEDULING','title','Agenda','destinationUrl','https://bloqueado.example.com/','visible',true),
    jsonb_build_object('position',5,'type','FOOD_MENU','title',null,'destinationUrl',null,'visible',false)))))->'menu'->>'draftRevision','2','MA salvo (com botao incompleto oculto)');
select is((public.nfc_save_menu_draft((select id from mn where n='MB'),1,jsonb_build_object('displayName','Menu B','description',null,'theme','LIGHT','buttons',
  jsonb_build_array(jsonb_build_object('position',1,'type','WEBSITE','title','B','destinationUrl','https://b.example.com/','visible',true)))))->'menu'->>'draftRevision','2','MB salvo');
select is((public.nfc_publish_menu((select id from mn where n='MB'),2,0,0,1,0,'edt-pub-mb'))->>'outcome','COMMITTED','MB publicado');
-- MA: torna publicavel (completa o oculto), publica e associa P1/P2/P3.
select is((public.nfc_save_menu_draft((select id from mn where n='MA'),2,jsonb_build_object('displayName','Menu A','description','Desc','theme','DARK','buttons',
  jsonb_build_array(jsonb_build_object('position',1,'type','WEBSITE','title','Site','destinationUrl','https://ok.example.com/','visible',true),
    jsonb_build_object('position',2,'type','SCHEDULING','title','Agenda','destinationUrl','https://bloqueado.example.com/','visible',true),
    jsonb_build_object('position',5,'type','FOOD_MENU','title','Cardapio','destinationUrl','https://cardapio.example.com/','visible',false)))))->'menu'->>'draftRevision','3','MA completo');
select is((public.nfc_publish_menu((select id from mn where n='MA'),3,0,0,1,0,'edt-pub-ma'))->>'outcome','COMMITTED','MA publicado');
select is((public.nfc_configure_plate_menu(p::uuid,0,(select id from mn where n='MA'),'edt-assoc-'||p))->'current'->>'mode','MENU','Associacao '||p)
  from unnest(array['4d000000-0000-4000-8000-000000000001','4d000000-0000-4000-8000-000000000002','4d000000-0000-4000-8000-000000000003']) p;
select is((public.nfc_configure_plate_menu('4d000000-0000-4000-8000-000000000005',0,(select id from mn where n='MB'),'edt-assoc-b'))->'current'->>'mode','MENU','Associacao em B');
select is((public.nfc_configure_plate_direct('4d000000-0000-4000-8000-000000000004',0,'edt-direct-4','https://direto.example.com/'))->'current'->>'mode','DIRECT','P4 em DIRECT');
select is((public.nfc_activate_plate('4d000000-0000-4000-8000-000000000001','PREPARED',1,'edt-act-1'))->>'outcome','COMMITTED','P1 ativada');
select is((public.nfc_block_plate('4d000000-0000-4000-8000-000000000003','edt-blk-p3','Placa furtada na loja'))->>'outcome','COMMITTED','P3 bloqueada');
select is((public.nfc_block_destination('2d000000-0000-4000-8000-000000000001','https://bloqueado.example.com/','edt-blk-d','Golpe reportado no destino'))->>'outcome','COMMITTED','Destino bloqueado em A');
-- Rascunho alterado depois da publicacao (o editor le o RASCUNHO, nunca a publicacao como se fosse rascunho).
select is((public.nfc_save_menu_draft((select id from mn where n='MA'),3,jsonb_build_object('displayName','Menu A v2','description',null,'theme','LIGHT','buttons',
  jsonb_build_array(jsonb_build_object('position',1,'type','WEBSITE','title','Site','destinationUrl','https://ok.example.com/','visible',true),
    jsonb_build_object('position',2,'type','SCHEDULING','title','Agenda','destinationUrl','https://bloqueado.example.com/','visible',true),
    jsonb_build_object('position',3,'type','FOOD_MENU','title',null,'destinationUrl',null,'visible',true)))))->'menu'->>'draftRevision','4','MA v2 em rascunho (incompleto)');

-- ===== CLIENTE A: rascunho + revisoes na mesma leitura; somente booleanos de bloqueio =====
set local request.jwt.claims = '{"sub":"1d000000-0000-4000-8000-000000000001","role":"authenticated"}';
create temp table ds on commit drop as select public.nfc_menu_draft_status((select id from mn where n='MA')) v;
create temp table sc on commit drop as select public.nfc_menu_scope((select id from mn where n='MA')) v;
select is((select ((v->'menu') - 'id'::text - 'organizationId'::text - 'currentPublicationId'::text) from ds),
  '{"draftRevision": 4, "scopeRevision": 3, "publicationRevision": 1}'::jsonb,'Revisoes do rascunho, da publicacao e do alcance');
select is((select v->'menu'->>'currentPublicationId' from ds),(select current_publication_id::text from public.nfc_menus where id=(select id from mn where n='MA')),'Publicacao vigente informada');
select is((select v->'draft' from ds),jsonb_build_object('displayName','Menu A v2','description',null,'theme','LIGHT','accent',null,'buttons',jsonb_build_array(
  jsonb_build_object('position',1,'type','WEBSITE','title','Site','destinationUrl','https://ok.example.com/','visible',true,'destinationBlocked',false),
  jsonb_build_object('position',2,'type','SCHEDULING','title','Agenda','destinationUrl','https://bloqueado.example.com/','visible',true,'destinationBlocked',true),
  jsonb_build_object('position',3,'type','FOOD_MENU','title',null,'destinationUrl',null,'visible',true,'destinationBlocked',false))),
  'Rascunho completo (inclusive incompleto) com destinationBlocked booleano');
select ok((select v::text from ds) || (select v::text from sc) !~* '(golpe|furtada|reason|applied|released|idempotency|hash|created_by)',
  'Sem motivo, autoria, datas, chaves ou hashes de bloqueio');
select is((select v->>'scopeRevision' from sc),(select scope_revision::text from public.nfc_menus where id=(select id from mn where n='MA')),'Alcance: revisao vigente');
select is((select string_agg(e->>'publicCode' || ':' || (e->>'status') || ':' || (e->>'plateBlocked') || ':' || (e->>'activeAndUnblocked') ||
  ':' || coalesce(e->>'locationId','-'), ',' order by e->>'publicCode') from sc, jsonb_array_elements(v->'plates') e),
  'edtAAAAAAAAAAAAAAAAAAQ:ACTIVE:false:true:3d000000-0000-4000-8000-000000000001,edtBBBBBBBBBBBBBBBBBBQ:INACTIVE:false:false:-,edtCCCCCCCCCCCCCCCCCCQ:PREPARED:true:false:-',
  'Alcance: TODAS as placas (ACTIVE, INACTIVE, bloqueada), sem placa DIRECT nem de outra empresa');
select is((select count(*)::int from public.nfc_security_blocks),0,'CLIENTE continua sem ler a tabela de seguranca');
-- Consistencia: confirmar com exatamente as revisoes lidas; qualquer mudanca concorrente => PT409.
select throws_ok(format($$select public.nfc_publish_menu(%L,%s,%s,%s,1,0,'edt-pub-incompleto')$$,(select id from mn where n='MA'),
  (select v->'menu'->>'draftRevision' from ds),(select v->'menu'->>'publicationRevision' from ds),(select v->>'scopeRevision' from sc)),'PT422',null,
  'Rascunho incompleto: nao publicavel');
select is((public.nfc_save_menu_draft((select id from mn where n='MA'),4,jsonb_build_object('displayName','Menu A v3','description',null,'theme','LIGHT','buttons',
  jsonb_build_array(jsonb_build_object('position',1,'type','WEBSITE','title','Site','destinationUrl','https://ok.example.com/','visible',true)))))->'menu'->>'draftRevision','5','MA v3 salvo pelo CLIENTE');
create temp table ds2 on commit drop as select public.nfc_menu_draft_status((select id from mn where n='MA')) v;
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"1d000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((public.nfc_configure_plate_menu('4d000000-0000-4000-8000-000000000004',1,(select id from mn where n='MA'),'edt-assoc-4'))->'current'->>'mode','MENU',
  'ADMIN associa P4 entre a revisao e a confirmacao');
set local request.jwt.claims = '{"sub":"1d000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok(format($$select public.nfc_publish_menu(%L,%s,%s,%s,1,0,'edt-pub-stale-scope')$$,(select id from mn where n='MA'),
  (select v->'menu'->>'draftRevision' from ds2),(select v->'menu'->>'publicationRevision' from ds2),(select v->'menu'->>'scopeRevision' from ds2)),'PT409',null,
  'Alcance mudou desde a revisao: PT409');
create temp table sc2 on commit drop as select public.nfc_menu_scope((select id from mn where n='MA')) v;
select is((select jsonb_array_length(v->'plates') from sc2),4,'Nova revisao de alcance mostra a placa associada');
select is((public.nfc_publish_menu((select id from mn where n='MA'),(select (v->'menu'->>'draftRevision')::bigint from ds2),
  (select (v->'menu'->>'publicationRevision')::bigint from ds2),(select (v->>'scopeRevision')::bigint from sc2),1,0,'edt-pub-ok'))->>'outcome','COMMITTED',
  'Confirmacao com as revisoes apresentadas: publica');
select throws_ok(format($$select public.nfc_publish_menu(%L,%s,%s,%s,1,0,'edt-pub-stale-pub')$$,(select id from mn where n='MA'),
  (select v->'menu'->>'draftRevision' from ds2),(select v->'menu'->>'publicationRevision' from ds2),(select v->>'scopeRevision' from sc2)),'PT409',null,
  'Publicacao vigente mudou desde a revisao: PT409');

-- ===== Isolamento, sem vinculo, anonimo, revogacao =====
set local request.jwt.claims = '{"sub":"1d000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select public.nfc_menu_draft_status((select id from mn where n='MA'))$$,'42501',null,'CLIENTE B nao le rascunho de A');
select throws_ok($$select public.nfc_menu_scope((select id from mn where n='MA'))$$,'42501',null,'CLIENTE B nao le alcance de A');
select is((public.nfc_menu_scope((select id from mn where n='MB')))->'plates'->0->>'publicCode','edtEEEEEEEEEEEEEEEEEEQ','CLIENTE B le o proprio alcance');
set local request.jwt.claims = '{"sub":"1d000000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok($$select public.nfc_menu_draft_status((select id from mn where n='MA'))$$,'42501',null,'Sem vinculo: negado');
select throws_ok($$select public.nfc_menu_scope((select id from mn where n='MA'))$$,'42501',null,'Sem vinculo: alcance negado');
select throws_ok($$select public.nfc_menu_draft_status('2d000000-0000-4000-8000-0000000000ff')$$,'42501',null,'Menu inexistente: negacao uniforme');
set local request.jwt.claims = '{"sub":"1d000000-0000-4000-8000-000000000005","role":"authenticated"}';
select is((public.nfc_menu_draft_status((select id from mn where n='MA')))->'draft'->>'displayName','Menu A v3','Segundo CLIENTE A le o rascunho');
reset role;
delete from public.organization_members where user_id='1d000000-0000-4000-8000-000000000005';
set local role authenticated;
select throws_ok($$select public.nfc_menu_draft_status((select id from mn where n='MA'))$$,'42501',null,'Vinculo revogado: rascunho negado com o mesmo JWT');
select throws_ok($$select public.nfc_menu_scope((select id from mn where n='MA'))$$,'42501',null,'Vinculo revogado: alcance negado com o mesmo JWT');
reset role;
set local role anon;
select throws_ok($$select public.nfc_menu_draft_status((select id from mn where n='MA'))$$,'42501',null,'Anonimo nao executa a leitura do rascunho');
select throws_ok($$select public.nfc_menu_scope((select id from mn where n='MA'))$$,'42501',null,'Anonimo nao executa a leitura do alcance');
reset role;
-- ADMIN sem vinculo (gestao digital global).
set local request.jwt.claims = '{"sub":"1d000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_menu_scope((select id from mn where n='MB')))->>'scopeRevision','1','ADMIN le alcance de qualquer empresa');
reset role;

select * from finish();
rollback;
