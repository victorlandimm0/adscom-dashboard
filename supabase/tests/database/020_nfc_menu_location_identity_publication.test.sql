-- SOMENTE LOCAL. Identidade do menu, M2.2: substituicoes por UNIDADE publicadas em snapshots imutaveis.
-- Somente unidades com substituicao EFETIVA (foto ou capa diferente de herdar) ganham linha; as demais usam a
-- identidade padrao imutavel da MESMA publicacao. Contador agregado location_identity_revision confirmado na publicacao
-- (PT409), revisoes por unidade preservadas, M5 preservado (dono dos menus sem acesso a unidades, placas e configuracoes).
begin isolation level serializable;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- 1 ADMIN, 2 CLIENTE A, 3 CLIENTE B.
insert into auth.users(id) values ('1f000000-0000-4000-8000-000000000001'), ('1f000000-0000-4000-8000-000000000002'),
  ('1f000000-0000-4000-8000-000000000003');
insert into public.organizations(id,name) values ('2f100000-0000-4000-8000-000000000001','TESTE M22 A'), ('2f100000-0000-4000-8000-000000000002','TESTE M22 B');
insert into public.organization_members(organization_id,user_id) values
  ('2f100000-0000-4000-8000-000000000001','1f000000-0000-4000-8000-000000000002'),
  ('2f100000-0000-4000-8000-000000000002','1f000000-0000-4000-8000-000000000003');
insert into public.user_global_roles(user_id,role) values ('1f000000-0000-4000-8000-000000000001','ADMIN_ADSCOM');
-- Unidades: L1, L2, L3, L4 (A) e LB (B).
insert into public.locations(id,organization_id,name) values
  ('3f100000-0000-4000-8000-000000000001','2f100000-0000-4000-8000-000000000001','Unidade 1'),
  ('3f100000-0000-4000-8000-000000000002','2f100000-0000-4000-8000-000000000001','Unidade 2'),
  ('3f100000-0000-4000-8000-000000000003','2f100000-0000-4000-8000-000000000001','Unidade 3'),
  ('3f100000-0000-4000-8000-000000000004','2f100000-0000-4000-8000-000000000001','Unidade 4'),
  ('3f100000-0000-4000-8000-0000000000b1','2f100000-0000-4000-8000-000000000002','Unidade B');
-- Ativos: d1 foto padrao, d2 capa padrao, d3 nova foto padrao, u1 foto L1, u2 capa L1, bb de B.
insert into public.nfc_identity_assets(id,organization_id,master_object,content_sha256,format,width,height,created_by)
select a::uuid, o::uuid, o||'/'||a||'/master.webp', repeat('a',64), 'webp', 800, 600, '1f000000-0000-4000-8000-000000000002'
from (values ('5f100000-0000-4000-8000-0000000000d1','2f100000-0000-4000-8000-000000000001'),
  ('5f100000-0000-4000-8000-0000000000d2','2f100000-0000-4000-8000-000000000001'),
  ('5f100000-0000-4000-8000-0000000000d3','2f100000-0000-4000-8000-000000000001'),
  ('5f100000-0000-4000-8000-0000000000e1','2f100000-0000-4000-8000-000000000001'),
  ('5f100000-0000-4000-8000-0000000000e2','2f100000-0000-4000-8000-000000000001'),
  ('5f100000-0000-4000-8000-0000000000bb','2f100000-0000-4000-8000-000000000002')) v(a,o);
create function pg_temp.img(asset text, x numeric, y numeric, z numeric) returns jsonb language sql as $f$
  select jsonb_build_object('assetId', asset, 'framing', jsonb_build_object('focusX', x, 'focusY', y, 'zoom', z)) $f$;

-- ===== Catalogo e menor privilegio =====
select col_not_null('public','nfc_menus','location_identity_revision','Contador agregado obrigatorio');
select col_default_is('public','nfc_menus','location_identity_revision','0','Contador agregado comeca em 0');
select ok(to_regprocedure('public.nfc_publish_menu(uuid,bigint,bigint,bigint,bigint,text)') is null
  and to_regprocedure('nfc_private.publish_menu(uuid,bigint,bigint,bigint,bigint,text)') is null,'Assinatura sem base das unidades removida');
select ok((select prosecdef and pg_get_userbyid(proowner)='nfc_menu_owner' and proconfig @> array['search_path=""']
  from pg_proc where oid='nfc_private.publish_menu(uuid,bigint,bigint,bigint,bigint,bigint,text)'::regprocedure),'Publicacao: DEFINER do nfc_menu_owner');
select ok((select not prosecdef and proconfig @> array['default_transaction_isolation=serializable']
  from pg_proc where oid='public.nfc_publish_menu(uuid,bigint,bigint,bigint,bigint,bigint,text)'::regprocedure),'Wrapper INVOKER serializable');
select ok(has_function_privilege('authenticated','public.nfc_publish_menu(uuid,bigint,bigint,bigint,bigint,bigint,text)','EXECUTE')
  and not has_function_privilege('anon','public.nfc_publish_menu(uuid,bigint,bigint,bigint,bigint,bigint,text)','EXECUTE'),'Somente authenticated publica');
select ok((select relrowsecurity from pg_class where oid='public.nfc_menu_publication_location_identities'::regclass),'RLS no snapshot por unidade');
select ok(has_table_privilege('authenticated','public.nfc_menu_publication_location_identities','SELECT')
  and not has_table_privilege('authenticated','public.nfc_menu_publication_location_identities','INSERT,UPDATE,DELETE')
  and not has_table_privilege('anon','public.nfc_menu_publication_location_identities','SELECT'),'Aplicacao so le o snapshot por unidade');
select ok(not has_table_privilege('nfc_menu_owner','public.nfc_menu_publication_location_identities','UPDATE,DELETE'),'Dono dos menus so insere o snapshot');
select ok(not has_table_privilege('nfc_resolver_owner','public.nfc_menu_publication_location_identities','SELECT'),'Resolvedor ainda nao le (M3)');
select ok(not has_table_privilege('nfc_menu_owner',t,'SELECT,INSERT,UPDATE,DELETE'),'M5: dono dos menus sem acesso a '||t)
  from unnest(array['public.locations','public.nfc_plates','public.nfc_plate_configurations']) t;
select is((select count(*)::int from pg_proc where pronamespace='nfc_private'::regnamespace and proname like '%scope_location%'),0,'Sem funcao de leitura de alcance (alternativa simples)');

-- ===== Rascunho: identidade padrao e substituicoes por unidade =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"1f000000-0000-4000-8000-000000000002","role":"authenticated"}';
create temp table mn(n text, id uuid) on commit drop;
grant all on mn to authenticated;
insert into mn select 'MA', (public.nfc_create_menu('2f100000-0000-4000-8000-000000000001','m22-menu-a')->'menu'->>'id')::uuid;
select is((public.nfc_save_menu_draft((select id from mn),1,jsonb_build_object('displayName','Menu M22','description',null,'theme','LIGHT','buttons',
  jsonb_build_array(jsonb_build_object('position',1,'type','WEBSITE','title','Site','destinationUrl','https://m22.example.com/','visible',true)))))->'menu'->>'draftRevision','2','Rascunho completo');
select is((public.nfc_save_menu_identity((select id from mn),1,jsonb_build_object('profile',pg_temp.img('5f100000-0000-4000-8000-0000000000d1',0.5,0.5,1),
  'cover',pg_temp.img('5f100000-0000-4000-8000-0000000000d2',0.4,0.6,1.5))))->'menu'->>'identityRevision','2','Identidade padrao com foto e capa');
select is((public.nfc_menu_identity_status((select id from mn)))->>'locationIdentityRevision','0','Sem substituicoes: contador agregado 0');
select is((public.nfc_save_menu_location_identity((select id from mn),'3f100000-0000-4000-8000-000000000001',0,jsonb_build_object(
  'profile',jsonb_build_object('mode','REPLACE','image',pg_temp.img('5f100000-0000-4000-8000-0000000000e1',0.2,0.3,2)),'cover',jsonb_build_object('mode','INHERIT'))))
  ->>'locationIdentityRevision','1','L1 substitui a foto e herda a capa: agregado 1');
select is((public.nfc_save_menu_location_identity((select id from mn),'3f100000-0000-4000-8000-000000000002',0,jsonb_build_object(
  'profile',jsonb_build_object('mode','INHERIT'),'cover',jsonb_build_object('mode','HIDE'))))->'identity'->>'revision','1','L2 herda a foto e oculta a capa (revisao propria 1)');
select is((public.nfc_save_menu_location_identity((select id from mn),'3f100000-0000-4000-8000-000000000003',0,jsonb_build_object(
  'profile',jsonb_build_object('mode','INHERIT'),'cover',jsonb_build_object('mode','INHERIT'))))->>'locationIdentityRevision','3','L3 herda tudo (sem substituicao efetiva): agregado 3');
select throws_ok($$select public.nfc_save_menu_location_identity((select id from mn),'3f100000-0000-4000-8000-000000000002',0,
  jsonb_build_object('profile',jsonb_build_object('mode','INHERIT'),'cover',jsonb_build_object('mode','INHERIT')))$$,'PT409',null,'Revisao da unidade desatualizada: PT409');
select throws_ok($$select public.nfc_save_menu_location_identity((select id from mn),'3f100000-0000-4000-8000-0000000000b1',0,
  jsonb_build_object('profile',jsonb_build_object('mode','INHERIT'),'cover',jsonb_build_object('mode','HIDE')))$$,'22023',null,'Unidade de outra empresa recusada');
select throws_ok($$select public.nfc_save_menu_location_identity((select id from mn),'3f100000-0000-4000-8000-000000000004',0,
  jsonb_build_object('profile',jsonb_build_object('mode','REPLACE','image',pg_temp.img('5f100000-0000-4000-8000-0000000000bb',0.5,0.5,1)),
  'cover',jsonb_build_object('mode','INHERIT')))$$,'22023',null,'Imagem de outra empresa recusada');
select throws_ok($$select public.nfc_save_menu_location_identity((select id from mn),'3f100000-0000-4000-8000-000000000004',0,
  jsonb_build_object('profile',jsonb_build_object('mode','HIDE'),'cover',jsonb_build_object('mode','INHERIT')))$$,'22023',null,'Foto nunca pode ser ocultada');
select is((public.nfc_menu_identity_status((select id from mn)))->>'locationIdentityRevision','3','Recusas nao avancam o agregado');
-- Edicoes independentes: padrao e unidades nao se invalidam.
select is((public.nfc_save_menu_identity((select id from mn),2,jsonb_build_object('profile',pg_temp.img('5f100000-0000-4000-8000-0000000000d1',0.5,0.5,1.2),
  'cover',pg_temp.img('5f100000-0000-4000-8000-0000000000d2',0.4,0.6,1.5))))->'menu'->>'identityRevision','3','Padrao salvo sem tocar nas unidades');
select is((select (identity_revision, location_identity_revision)::text from public.nfc_menus where id=(select id from mn)),'(3,3)','Revisoes independentes');

-- ===== Publicacao: confirma o agregado; snapshot so das unidades com substituicao efetiva =====
select throws_ok($$select public.nfc_publish_menu((select id from mn),2,0,0,3,2,'m22-pub-1')$$,'PT409',null,'Agregado das unidades desatualizado: PT409');
select throws_ok($$select public.nfc_publish_menu((select id from mn),2,0,0,3,4,'m22-pub-1')$$,'PT409',null,'Agregado adiantado: PT409');
select throws_ok($$select public.nfc_publish_menu((select id from mn),2,0,0,3,-1,'m22-pub-1')$$,'22023',null,'Agregado negativo: pedido invalido');
create temp table pub on commit drop as select public.nfc_publish_menu((select id from mn),2,0,0,3,3,'m22-pub-1') v;
grant all on pub to authenticated;
select is((select v->>'outcome' from pub),'COMMITTED','Publica com as revisoes revisadas');
select is((select v->'current'->>'locationIdentityRevision' from pub),'3','Resposta informa o agregado publicado');
select is((public.nfc_publish_menu((select id from mn),2,0,0,3,3,'m22-pub-1'))->>'outcome','IDEMPOTENT_REPLAY','Replay');
select throws_ok($$select public.nfc_publish_menu((select id from mn),2,0,0,3,2,'m22-pub-1')$$,'23505',null,'Mesma chave com outro agregado: conflito');
reset role;
select is((select (location_identity_revision, location_override_count)::text from public.nfc_menu_publications where id=(select (v->>'publicationId')::uuid from pub)),
  '(3,2)','Publicacao registra o agregado e 2 unidades com substituicao efetiva');
select is((select string_agg(location_id::text||':'||location_revision||':'||profile_mode||':'||profile_asset_id||':'||profile_focus_x||','||profile_focus_y||','||profile_zoom
    ||':'||cover_mode||':'||coalesce(cover_asset_id::text,'-')||':'||coalesce(cover_zoom::text,'-'), ' | ' order by location_id)
  from public.nfc_menu_publication_location_identities where publication_id=(select (v->>'publicationId')::uuid from pub)),
  '3f100000-0000-4000-8000-000000000001:1:REPLACE:5f100000-0000-4000-8000-0000000000e1:0.2,0.3,2:INHERIT:5f100000-0000-4000-8000-0000000000d2:1.5'
  ||' | 3f100000-0000-4000-8000-000000000002:1:INHERIT:5f100000-0000-4000-8000-0000000000d1:0.5,0.5,1.2:HIDE:-:-',
  'Snapshot EFETIVO: L1 foto propria + capa herdada; L2 foto herdada (enquadramento da revisao) + capa oculta; L3 ausente');
-- Leitura para o M3, somente do publicado: unidade listada => linha; demais (L3, L4 e placa sem unidade) => padrao da mesma publicacao.
select is((select string_agg(l.id::text||'='||coalesce(u.profile_asset_id, p.profile_asset_id)::text||'/'||coalesce(case when u.location_id is not null then u.cover_asset_id::text
    else p.cover_asset_id::text end,'oculta'), ',' order by l.id)
  from public.locations l cross join public.nfc_menu_publications p
  left join public.nfc_menu_publication_location_identities u on u.publication_id = p.id and u.location_id = l.id
  where p.id=(select (v->>'publicationId')::uuid from pub) and l.organization_id='2f100000-0000-4000-8000-000000000001'),
  '3f100000-0000-4000-8000-000000000001=5f100000-0000-4000-8000-0000000000e1/5f100000-0000-4000-8000-0000000000d2,'
  ||'3f100000-0000-4000-8000-000000000002=5f100000-0000-4000-8000-0000000000d1/oculta,'
  ||'3f100000-0000-4000-8000-000000000003=5f100000-0000-4000-8000-0000000000d1/5f100000-0000-4000-8000-0000000000d2,'
  ||'3f100000-0000-4000-8000-000000000004=5f100000-0000-4000-8000-0000000000d1/5f100000-0000-4000-8000-0000000000d2',
  'Identidade efetiva de cada unidade derivada SOMENTE dos snapshots (inclui unidade associada depois)');

-- ===== Rascunho muda depois: publicacoes anteriores intactas; restaurar heranca vale na proxima publicacao =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"1f000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((public.nfc_save_menu_location_identity((select id from mn),'3f100000-0000-4000-8000-000000000001',1,jsonb_build_object(
  'profile',jsonb_build_object('mode','INHERIT'),'cover',jsonb_build_object('mode','INHERIT'))))->>'locationIdentityRevision','4','L1 restaura a heranca no rascunho');
select is((public.nfc_save_menu_identity((select id from mn),3,jsonb_build_object('profile',pg_temp.img('5f100000-0000-4000-8000-0000000000d3',0.5,0.5,1),'cover',null)))
  ->'menu'->>'identityRevision','4','Padrao troca a foto e remove a capa no rascunho');
reset role;
select is((select count(*)::int from public.nfc_menu_publication_location_identities where publication_id=(select (v->>'publicationId')::uuid from pub)),2,
  'Snapshot anterior continua com as 2 unidades');
select is((select (unreferenced_since is null)::text from public.nfc_identity_assets where id='5f100000-0000-4000-8000-0000000000e1'),'true',
  'Foto usada SO pelo snapshot de unidade continua referenciada');
select throws_ok($$delete from public.nfc_identity_assets where id='5f100000-0000-4000-8000-0000000000e1'$$,'23503',null,'Imagem de snapshot de unidade nao pode ser apagada');
select throws_ok($$update public.nfc_menu_publication_location_identities set cover_mode='INHERIT' where location_id='3f100000-0000-4000-8000-000000000002'$$,
  '23514',null,'Snapshot por unidade imutavel (UPDATE)');
select throws_ok($$delete from public.nfc_menu_publication_location_identities where location_id='3f100000-0000-4000-8000-000000000002'$$,
  '23514',null,'Snapshot por unidade imutavel (DELETE)');
select throws_ok($$delete from public.locations where id='3f100000-0000-4000-8000-000000000002'$$,'23503',null,'Unidade presente em snapshot nao pode ser apagada');
set local role authenticated;
set local request.jwt.claims = '{"sub":"1f000000-0000-4000-8000-000000000001","role":"authenticated"}';
create temp table pub2 on commit drop as select public.nfc_publish_menu((select id from mn),2,1,0,4,4,'m22-pub-2') v;
reset role;
select is((select string_agg(location_id::text||':'||profile_asset_id||':'||cover_mode||':'||coalesce(cover_asset_id::text,'-'), ' | ' order by location_id)
  from public.nfc_menu_publication_location_identities where publication_id=(select (v->>'publicationId')::uuid from pub2)),
  '3f100000-0000-4000-8000-000000000002:5f100000-0000-4000-8000-0000000000d3:HIDE:-',
  'Nova publicacao: L1 volta a herdar (sem linha); L2 com a NOVA foto padrao herdada e capa oculta');
select is((select count(*)::int from public.nfc_menu_publication_location_identities where publication_id=(select (v->>'publicationId')::uuid from pub)),2,
  'Historico preservado');

-- ===== Integridade do snapshot (mesmo para o proprietario do banco) =====
select throws_ok($$insert into public.nfc_menu_publication_location_identities(organization_id,publication_id,location_id,location_revision,profile_mode,
  profile_asset_id,profile_focus_x,profile_focus_y,profile_zoom,cover_mode) select '2f100000-0000-4000-8000-000000000001',(v->>'publicationId')::uuid,
  '3f100000-0000-4000-8000-0000000000b1',1,'INHERIT','5f100000-0000-4000-8000-0000000000d1',0.5,0.5,1,'HIDE' from pub$$,'23503',null,'Unidade de outra empresa: FK composta');
select throws_ok($$insert into public.nfc_menu_publication_location_identities(organization_id,publication_id,location_id,location_revision,profile_mode,
  profile_asset_id,profile_focus_x,profile_focus_y,profile_zoom,cover_mode) select '2f100000-0000-4000-8000-000000000001',(v->>'publicationId')::uuid,
  '3f100000-0000-4000-8000-000000000004',1,'REPLACE','5f100000-0000-4000-8000-0000000000bb',0.5,0.5,1,'HIDE' from pub$$,'23503',null,'Imagem de outra empresa: FK composta');
select throws_ok($$insert into public.nfc_menu_publication_location_identities(organization_id,publication_id,location_id,location_revision,profile_mode,
  profile_asset_id,profile_focus_x,profile_focus_y,profile_zoom,cover_mode,cover_asset_id,cover_focus_x,cover_focus_y,cover_zoom) select
  '2f100000-0000-4000-8000-000000000001',(v->>'publicationId')::uuid,'3f100000-0000-4000-8000-000000000004',1,'INHERIT','5f100000-0000-4000-8000-0000000000d1',
  0.5,0.5,1,'HIDE','5f100000-0000-4000-8000-0000000000d2',0.5,0.5,1 from pub$$,'23514',null,'Capa oculta com imagem: recusado');
select throws_ok($$insert into public.nfc_menu_publication_location_identities(organization_id,publication_id,location_id,location_revision,profile_mode,cover_mode)
  select '2f100000-0000-4000-8000-000000000001',(v->>'publicationId')::uuid,'3f100000-0000-4000-8000-000000000004',1,'INHERIT','INHERIT' from pub$$,
  '23514',null,'Foto efetiva obrigatoria no snapshot');
select throws_ok($$insert into public.nfc_menu_publication_location_identities(organization_id,publication_id,location_id,location_revision,profile_mode,
  profile_asset_id,profile_focus_x,profile_focus_y,profile_zoom,cover_mode) select '2f100000-0000-4000-8000-000000000001',(v->>'publicationId')::uuid,
  '3f100000-0000-4000-8000-000000000004',1,'INHERIT','5f100000-0000-4000-8000-0000000000d1',0.5,0.5,1,'INHERIT' from pub$$,
  '23514',null,'Linha sem substituicao efetiva (herda tudo) recusada');

-- ===== Isolamento =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"1f000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.nfc_menu_publication_location_identities),0,'CLIENTE B nao le snapshots por unidade de A');
select throws_ok($$select public.nfc_save_menu_location_identity((select id from mn),'3f100000-0000-4000-8000-000000000004',0,
  jsonb_build_object('profile',jsonb_build_object('mode','INHERIT'),'cover',jsonb_build_object('mode','HIDE')))$$,'42501',null,'CLIENTE B nao altera unidade de A');
set local request.jwt.claims = '{"sub":"1f000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.nfc_menu_publication_location_identities),3,'CLIENTE A le os snapshots por unidade da propria empresa');
reset role;

-- ===== Compatibilidade: publicacao do M2.1 (sem colunas de unidade) continua valida =====
select ok((select pg_get_constraintdef(oid) like '%location_identity_revision IS NULL%' from pg_constraint
  where conname='nfc_menu_publications_location_identity_check'),'Publicacoes antigas (sem agregado) aceitas pela restricao');

select * from finish();
rollback;
