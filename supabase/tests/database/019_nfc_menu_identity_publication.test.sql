-- SOMENTE LOCAL. Identidade do menu, M2.1: foto de perfil OBRIGATORIA em novas publicacoes, snapshot IMUTAVEL da
-- identidade padrao (foto, capa e enquadramento) na publicacao, base de identity_revision (PT409), publicacoes antigas
-- sem foto preservadas, isolamento entre empresas e protecao de ativos referenciados por publicacoes.
-- Entrega publica (resolvedor) e substituicoes por unidade (M2.2) fora do escopo.
begin isolation level serializable;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- 1 ADMIN, 2 CLIENTE A, 3 CLIENTE B, 4 CLIENTE A revogado depois.
insert into auth.users(id) values ('1e000000-0000-4000-8000-000000000001'), ('1e000000-0000-4000-8000-000000000002'),
  ('1e000000-0000-4000-8000-000000000003'), ('1e000000-0000-4000-8000-000000000004');
insert into public.organizations(id,name) values ('2e000000-0000-4000-8000-000000000001','TESTE M21 A'), ('2e000000-0000-4000-8000-000000000002','TESTE M21 B');
insert into public.organization_members(organization_id,user_id) values
  ('2e000000-0000-4000-8000-000000000001','1e000000-0000-4000-8000-000000000002'),
  ('2e000000-0000-4000-8000-000000000002','1e000000-0000-4000-8000-000000000003'),
  ('2e000000-0000-4000-8000-000000000001','1e000000-0000-4000-8000-000000000004');
insert into public.user_global_roles(user_id,role) values ('1e000000-0000-4000-8000-000000000001','ADMIN_ADSCOM');
-- Ativos ja registrados (A1 foto, A2 capa, A3 nova foto, B1 de outra empresa).
insert into public.nfc_identity_assets(id,organization_id,master_object,content_sha256,format,width,height,created_by)
select a::uuid, o::uuid, o||'/'||a||'/master.webp', repeat('a',64), 'webp', 800, 600, '1e000000-0000-4000-8000-000000000002'
from (values ('5e000000-0000-4000-8000-0000000000a1','2e000000-0000-4000-8000-000000000001'),
  ('5e000000-0000-4000-8000-0000000000a2','2e000000-0000-4000-8000-000000000001'),
  ('5e000000-0000-4000-8000-0000000000a3','2e000000-0000-4000-8000-000000000001'),
  ('5e000000-0000-4000-8000-0000000000b1','2e000000-0000-4000-8000-000000000002')) v(a,o);

-- ===== Catalogo =====
select ok(to_regprocedure('public.nfc_publish_menu(uuid,bigint,bigint,bigint,text)') is null
  and to_regprocedure('nfc_private.publish_menu(uuid,bigint,bigint,bigint,text)') is null,'Assinatura sem base de identidade removida');
select ok((select prosecdef and pg_get_userbyid(proowner)='nfc_menu_owner' and proconfig @> array['search_path=""']
  from pg_proc where oid='nfc_private.publish_menu(uuid,bigint,bigint,bigint,bigint,bigint,text)'::regprocedure),'Publicacao: DEFINER do nfc_menu_owner, search_path fixo');
select ok((select not prosecdef and proconfig @> array['default_transaction_isolation=serializable']
  from pg_proc where oid='public.nfc_publish_menu(uuid,bigint,bigint,bigint,bigint,bigint,text)'::regprocedure),'Wrapper INVOKER declara SERIALIZABLE');
select ok(has_function_privilege('authenticated','public.nfc_publish_menu(uuid,bigint,bigint,bigint,bigint,bigint,text)','EXECUTE')
  and not has_function_privilege('anon','public.nfc_publish_menu(uuid,bigint,bigint,bigint,bigint,bigint,text)','EXECUTE')
  and not has_function_privilege('service_role','public.nfc_publish_menu(uuid,bigint,bigint,bigint,bigint,bigint,text)','EXECUTE'),'Somente authenticated publica');
-- M3.0: o resolvedor passa a ler a identidade PUBLICADA (nunca o rascunho; ver 021).
select ok(has_column_privilege('nfc_resolver_owner','public.nfc_menu_publications',c,'SELECT'),'Resolvedor le '||c||' da publicacao (M3.0)')
  from unnest(array['identity_revision','profile_asset_id','cover_asset_id','profile_zoom']) c;
select ok(not has_column_privilege('nfc_menu_owner','public.nfc_menu_publications',c,'UPDATE'),'Dono dos menus nao altera '||c)
  from unnest(array['identity_revision','profile_asset_id','profile_focus_x','cover_asset_id','cover_zoom']) c;

-- ===== Publicacao ANTIGA sem foto (forma anterior ao M2.1), preservada =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"1e000000-0000-4000-8000-000000000002","role":"authenticated"}';
create temp table mn(n text, id uuid) on commit drop;
grant all on mn to authenticated;
insert into mn select 'ML', (public.nfc_create_menu('2e000000-0000-4000-8000-000000000001','m21-legacy')->'menu'->>'id')::uuid;
insert into mn select 'MA', (public.nfc_create_menu('2e000000-0000-4000-8000-000000000001','m21-menu-a')->'menu'->>'id')::uuid;
select is((public.nfc_save_menu_draft(id,1,jsonb_build_object('displayName','Menu '||n,'description',null,'theme','LIGHT','buttons',
  jsonb_build_array(jsonb_build_object('position',1,'type','WEBSITE','title','Site','destinationUrl','https://m21.example.com/','visible',true)))))->'menu'->>'draftRevision',
  '2','Rascunho completo de '||n) from mn order by n;
reset role;
insert into public.nfc_menu_publications(id,organization_id,menu_id,revision,draft_revision,display_name,description,theme,button_count,
  draft_updated_at,draft_updated_by,idempotency_key,request_hash,created_by,scope_revision)
select '6e000000-0000-4000-8000-000000000001', '2e000000-0000-4000-8000-000000000001', id, 1, 2, 'Menu ML', null, 'LIGHT', 1, now(),
  '1e000000-0000-4000-8000-000000000002', 'm21-legacy-pub', repeat('0',64), '1e000000-0000-4000-8000-000000000002', 0 from mn where n='ML';
insert into public.nfc_menu_publication_buttons(organization_id,publication_id,position,button_type,title,destination_url,visible)
values ('2e000000-0000-4000-8000-000000000001','6e000000-0000-4000-8000-000000000001',1,'WEBSITE','Site','https://m21.example.com/',true);
update public.nfc_menus set current_publication_id='6e000000-0000-4000-8000-000000000001', publication_revision=1 where id=(select id from mn where n='ML');
select is((select (identity_revision is null and profile_asset_id is null and cover_asset_id is null)::text from public.nfc_menu_publications
  where id='6e000000-0000-4000-8000-000000000001'),'true','Publicacao antiga sem foto continua valida (colunas nulas)');

-- ===== Foto obrigatoria; bases de revisao; snapshot =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"1e000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select public.nfc_publish_menu((select id from mn where n='MA'),2,0,0,1,0,'m21-pub-sem-foto')$$,'PT422',null,'Sem foto de perfil: nao publicavel');
select throws_ok($$select public.nfc_publish_menu((select id from mn where n='ML'),2,1,0,1,0,'m21-pub-legado')$$,'PT422',null,'Menu com publicacao antiga sem foto: NOVA publicacao exige foto');
select is((select current_publication_id::text from public.nfc_menus where id=(select id from mn where n='ML')),'6e000000-0000-4000-8000-000000000001',
  'Publicacao antiga continua vigente apos a recusa');
select is((public.nfc_save_menu_identity((select id from mn where n='MA'),1,jsonb_build_object(
  'profile',jsonb_build_object('assetId','5e000000-0000-4000-8000-0000000000a1','framing',jsonb_build_object('focusX',0.3,'focusY',0.4,'zoom',1.6)),
  'cover',jsonb_build_object('assetId','5e000000-0000-4000-8000-0000000000a2','framing',jsonb_build_object('focusX',0.5,'focusY',0.25,'zoom',2)))))->'menu'->>'identityRevision',
  '2','Identidade com foto e capa salva no rascunho');
select throws_ok($$select public.nfc_publish_menu((select id from mn where n='MA'),2,0,0,1,0,'m21-pub-1')$$,'PT409',null,'Identidade desatualizada (1 x 2): PT409');
select throws_ok($$select public.nfc_publish_menu((select id from mn where n='MA'),2,0,0,3,0,'m21-pub-1')$$,'PT409',null,'Identidade adiantada (3 x 2): PT409');
select throws_ok($$select public.nfc_publish_menu((select id from mn where n='MA'),2,0,0,0,0,'m21-pub-1')$$,'22023',null,'Base de identidade 0: pedido invalido');
select throws_ok($$select public.nfc_publish_menu((select id from mn where n='MA'),2,0,0,null,0,'m21-pub-1')$$,'22023',null,'Base de identidade ausente: pedido invalido');
create temp table pub on commit drop as select public.nfc_publish_menu((select id from mn where n='MA'),2,0,0,2,0,'m21-pub-1') v;
select is((select v->>'outcome' from pub),'COMMITTED','Publica com a identidade revisada');
select is((select v->'current'->>'identityRevision' from pub),'2','Resposta informa a identidade publicada');
select is((select v->'menu'->>'identityRevision' from pub),'2','Resposta informa a identidade do rascunho');
select is((select (identity_revision, profile_asset_id, profile_focus_x, profile_focus_y, profile_zoom, cover_asset_id, cover_focus_x, cover_focus_y, cover_zoom)::text
  from public.nfc_menu_publications where id=(select (v->>'publicationId')::uuid from pub)),
  '(2,5e000000-0000-4000-8000-0000000000a1,0.3,0.4,1.6,5e000000-0000-4000-8000-0000000000a2,0.5,0.25,2)','Snapshot com foto, capa e enquadramento');
select is((public.nfc_publish_menu((select id from mn where n='MA'),2,0,0,2,0,'m21-pub-1'))->>'outcome','IDEMPOTENT_REPLAY','Mesma publicacao: replay');
select throws_ok($$select public.nfc_publish_menu((select id from mn where n='MA'),2,0,0,1,0,'m21-pub-1')$$,'23505',null,'Mesma chave com outra base de identidade: conflito');

-- ===== Rascunho muda depois: a publicacao nao muda =====
select is((public.nfc_save_menu_identity((select id from mn where n='MA'),2,jsonb_build_object(
  'profile',jsonb_build_object('assetId','5e000000-0000-4000-8000-0000000000a3','framing',jsonb_build_object('focusX',0.5,'focusY',0.5,'zoom',1)),
  'cover',null)))->'menu'->>'identityRevision','3','Rascunho troca a foto e remove a capa');
select is((select (identity_revision, profile_asset_id, cover_asset_id, cover_zoom)::text from public.nfc_menu_publications
  where id=(select (v->>'publicationId')::uuid from pub)),'(2,5e000000-0000-4000-8000-0000000000a1,5e000000-0000-4000-8000-0000000000a2,2)',
  'Snapshot publicado intacto apos mudar o rascunho');
reset role;
select is((select string_agg(id::text||':'||(unreferenced_since is null)::text, ',' order by id) from public.nfc_identity_assets
  where organization_id='2e000000-0000-4000-8000-000000000001'),
  '5e000000-0000-4000-8000-0000000000a1:true,5e000000-0000-4000-8000-0000000000a2:true,5e000000-0000-4000-8000-0000000000a3:true',
  'Foto e capa fora do rascunho continuam referenciadas pela publicacao (fora da limpeza)');
select throws_ok($$update public.nfc_menu_publications set profile_asset_id='5e000000-0000-4000-8000-0000000000a3'
  where id=(select (v->>'publicationId')::uuid from pub)$$,'23514',null,'Snapshot imutavel mesmo para o proprietario');
select throws_ok($$delete from public.nfc_identity_assets where id='5e000000-0000-4000-8000-0000000000a2'$$,'23503',null,
  'Ativo publicado nao pode ser apagado (FK restrict)');

-- ===== Integridade: ativo de outra empresa e forma do snapshot =====
select throws_ok($$insert into public.nfc_menu_publications(id,organization_id,menu_id,revision,draft_revision,display_name,theme,button_count,
  draft_updated_at,draft_updated_by,idempotency_key,request_hash,created_by,scope_revision,identity_revision,profile_asset_id,profile_focus_x,profile_focus_y,profile_zoom)
  select gen_random_uuid(),'2e000000-0000-4000-8000-000000000001',id,9,2,'x','LIGHT',1,now(),'1e000000-0000-4000-8000-000000000002','m21-x',repeat('0',64),
  '1e000000-0000-4000-8000-000000000002',0,1,'5e000000-0000-4000-8000-0000000000b1',0.5,0.5,1 from mn where n='MA'$$,'23503',null,
  'Snapshot com foto de OUTRA empresa e recusado pela FK composta');
select throws_ok($$insert into public.nfc_menu_publications(id,organization_id,menu_id,revision,draft_revision,display_name,theme,button_count,
  draft_updated_at,draft_updated_by,idempotency_key,request_hash,created_by,scope_revision,identity_revision)
  select gen_random_uuid(),'2e000000-0000-4000-8000-000000000001',id,9,2,'x','LIGHT',1,now(),'1e000000-0000-4000-8000-000000000002','m21-y',repeat('0',64),
  '1e000000-0000-4000-8000-000000000002',0,1 from mn where n='MA'$$,'23514',null,'Snapshot com identidade e sem foto e recusado');
select throws_ok($$insert into public.nfc_menu_publications(id,organization_id,menu_id,revision,draft_revision,display_name,theme,button_count,
  draft_updated_at,draft_updated_by,idempotency_key,request_hash,created_by,scope_revision,identity_revision,profile_asset_id,profile_focus_x,profile_focus_y,profile_zoom)
  select gen_random_uuid(),'2e000000-0000-4000-8000-000000000001',id,9,2,'x','LIGHT',1,now(),'1e000000-0000-4000-8000-000000000002','m21-z',repeat('0',64),
  '1e000000-0000-4000-8000-000000000002',0,1,'5e000000-0000-4000-8000-0000000000a1',0.5,0.5,0.9 from mn where n='MA'$$,'23514',null,'Enquadramento invalido no snapshot recusado');

-- ===== Isolamento e revogacao =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"1e000000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok($$select public.nfc_publish_menu((select id from mn where n='MA'),2,1,0,3,0,'m21-pub-b')$$,'42501',null,'CLIENTE B nao publica menu de A');
select is((select count(*)::int from public.nfc_menu_publications where organization_id='2e000000-0000-4000-8000-000000000001'),0,'CLIENTE B nao le snapshots de A');
set local request.jwt.claims = '{"sub":"1e000000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.nfc_menu_publications where organization_id='2e000000-0000-4000-8000-000000000001' and identity_revision=2),1,
  'Membro de A le o snapshot da propria empresa');
reset role;
delete from public.organization_members where user_id='1e000000-0000-4000-8000-000000000004';
set local role authenticated;
set local request.jwt.claims = '{"sub":"1e000000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok($$select public.nfc_publish_menu((select id from mn where n='MA'),2,1,0,3,0,'m21-pub-rev')$$,'42501',null,'CLIENTE revogado nao publica');
set local request.jwt.claims = '{"sub":"1e000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((public.nfc_publish_menu((select id from mn where n='MA'),2,1,0,3,0,'m21-pub-adm'))->'current'->>'identityRevision','3','ADMIN publica a nova identidade');
reset role;
select is((select (revision, identity_revision, profile_asset_id, cover_asset_id is null)::text from public.nfc_menu_publications
  where menu_id=(select id from mn where n='MA') order by revision desc limit 1),'(2,3,5e000000-0000-4000-8000-0000000000a3,t)',
  'Nova publicacao com a foto nova e sem capa; a anterior continua no historico');
select is((select count(*)::int from public.nfc_menu_publications where menu_id=(select id from mn where n='MA')),2,'Historico com as duas publicacoes');

select * from finish();
rollback;
