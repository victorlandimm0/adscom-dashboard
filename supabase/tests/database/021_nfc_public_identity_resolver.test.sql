-- SOMENTE LOCAL. M3.0: resolvedor publico com a identidade EFETIVA da publicacao VIGENTE (padrao ou linha da unidade),
-- funcao de imagem que so devolve o caminho de imagem efetiva de placa ativa e desbloqueada, permissoes minimas do dono
-- do resolvedor (nunca o rascunho) e identidade LEITORA restrita a objetos de publicacoes vigentes.
begin isolation level serializable;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
-- Objetos preexistentes permitidos pelo contrato de publicacao vigente; expectativa
-- independente do helper/policy que sera testado e sem excluir historicos/orfaos da consulta real.
create temp table existing_reader_assets on commit drop as
select split_part(s.name,'/',2) as asset from storage.objects s join public.nfc_identity_assets a
on a.master_object=s.name and a.organization_id::text=split_part(s.name,'/',1)
where s.bucket_id='nfc-identity-masters' and (
 exists(select 1 from public.nfc_menus m join public.nfc_menu_publications p
   on p.id=m.current_publication_id and p.organization_id=m.organization_id
   where p.organization_id=a.organization_id and a.id in (p.profile_asset_id,p.cover_asset_id))
 or exists(select 1 from public.nfc_menus m join public.nfc_menu_publication_location_identities u
   on u.publication_id=m.current_publication_id and u.organization_id=m.organization_id
   where u.organization_id=a.organization_id and a.id in (u.profile_asset_id,u.cover_asset_id)));
grant select on existing_reader_assets to authenticated;
-- Permite assumir o executor dentro desta transacao de teste (desfeita pelo rollback), como no 013.
grant nfc_resolver_executor to postgres with inherit false, set true;

-- 1 ADMIN, 2 CLIENTE A, 3 leitor, 4 gravador, 5 CLIENTE B.
insert into auth.users(id) values ('1b300000-0000-4000-8000-000000000001'), ('1b300000-0000-4000-8000-000000000002'),
  ('1b300000-0000-4000-8000-000000000003'), ('1b300000-0000-4000-8000-000000000004'), ('1b300000-0000-4000-8000-000000000005');
insert into public.organizations(id,name) values ('2b300000-0000-4000-8000-000000000001','TESTE M30 A'), ('2b300000-0000-4000-8000-000000000002','TESTE M30 B');
insert into public.organization_members(organization_id,user_id) values ('2b300000-0000-4000-8000-000000000001','1b300000-0000-4000-8000-000000000002'),
  ('2b300000-0000-4000-8000-000000000002','1b300000-0000-4000-8000-000000000005');
insert into public.user_global_roles(user_id,role) values ('1b300000-0000-4000-8000-000000000001','ADMIN_ADSCOM');
insert into nfc_private.identity_storage_writers(user_id) values ('1b300000-0000-4000-8000-000000000004');
insert into nfc_private.identity_storage_readers(user_id) values ('1b300000-0000-4000-8000-000000000003');
insert into public.locations(id,organization_id,name) values
  ('3b300000-0000-4000-8000-000000000001','2b300000-0000-4000-8000-000000000001','M30 Unidade 1'),
  ('3b300000-0000-4000-8000-000000000002','2b300000-0000-4000-8000-000000000001','M30 Unidade 2');
-- Ativos: a1 foto padrao, a2 capa padrao, a3 foto da L1, a4 so no rascunho, a5 nova foto padrao (republicacao).
insert into public.nfc_identity_assets(id,organization_id,master_object,content_sha256,format,width,height,created_by)
select a::uuid,'2b300000-0000-4000-8000-000000000001','2b300000-0000-4000-8000-000000000001/'||a||'/master.webp',repeat(c,64),'webp',800,600,'1b300000-0000-4000-8000-000000000002'
from (values ('5b300000-0000-4000-8000-0000000000a1','1'),('5b300000-0000-4000-8000-0000000000a2','2'),('5b300000-0000-4000-8000-0000000000a3','3'),
  ('5b300000-0000-4000-8000-0000000000a4','4'),('5b300000-0000-4000-8000-0000000000a5','5')) v(a,c);
-- Objetos (metadados) gravados pelo gravador; mais um orfao sem ativo.
insert into storage.objects(bucket_id,name,owner_id,metadata)
select 'nfc-identity-masters', master_object, '1b300000-0000-4000-8000-000000000004', '{"mimetype":"image/webp","size":10}'::jsonb
from public.nfc_identity_assets where organization_id='2b300000-0000-4000-8000-000000000001';
insert into storage.objects(bucket_id,name,owner_id,metadata) values ('nfc-identity-masters',
  '2b300000-0000-4000-8000-000000000001/5b300000-0000-4000-8000-0000000000ff/master.webp','1b300000-0000-4000-8000-000000000004','{"mimetype":"image/webp","size":10}');
-- Placas: P1 unidade 1, P2 unidade 2, P0 sem unidade, PL menu antigo sem identidade, PX bloqueada depois, PP preparada.
insert into public.nfc_plates(id,organization_id,public_code,status,created_by,location_id) values
('4b300000-0000-4000-8000-000000000001','2b300000-0000-4000-8000-000000000001','m30AAAAAAAAAAAAAAAAAAQ','PREPARED','1b300000-0000-4000-8000-000000000001','3b300000-0000-4000-8000-000000000001'),
('4b300000-0000-4000-8000-000000000002','2b300000-0000-4000-8000-000000000001','m30BBBBBBBBBBBBBBBBBBQ','PREPARED','1b300000-0000-4000-8000-000000000001','3b300000-0000-4000-8000-000000000002'),
('4b300000-0000-4000-8000-000000000003','2b300000-0000-4000-8000-000000000001','m30CCCCCCCCCCCCCCCCCCQ','PREPARED','1b300000-0000-4000-8000-000000000001',null),
('4b300000-0000-4000-8000-000000000004','2b300000-0000-4000-8000-000000000001','m30DDDDDDDDDDDDDDDDDDQ','PREPARED','1b300000-0000-4000-8000-000000000001',null),
('4b300000-0000-4000-8000-000000000005','2b300000-0000-4000-8000-000000000001','m30EEEEEEEEEEEEEEEEEEQ','PREPARED','1b300000-0000-4000-8000-000000000001',null),
('4b300000-0000-4000-8000-000000000006','2b300000-0000-4000-8000-000000000001','m30FFFFFFFFFFFFFFFFFFQ','PREPARED','1b300000-0000-4000-8000-000000000001',null);
create function pg_temp.img(asset text, x numeric, y numeric, z numeric) returns jsonb language sql as $f$
  select jsonb_build_object('assetId', asset, 'framing', jsonb_build_object('focusX', x, 'focusY', y, 'zoom', z)) $f$;
create function pg_temp.v(c text) returns text language sql as $f$ select repeat(c, 16) $f$;

-- ===== Catalogo e permissoes minimas =====
select ok((select prosecdef and pg_get_userbyid(proowner)='nfc_resolver_owner' and proconfig @> array['search_path=""'] from pg_proc where oid=f::regprocedure),
  'DEFINER do dono do resolvedor: '||f)
  from unnest(array['nfc_private.resolve_plate(text)','nfc_private.resolve_plate_identity_image(text,text,text)','nfc_private.resolve_plate_effective(text)']) f;
select ok(has_function_privilege('nfc_resolver_executor','nfc_private.resolve_plate(text)','EXECUTE')
  and has_function_privilege('nfc_resolver_executor','nfc_private.resolve_plate_identity_image(text,text,text)','EXECUTE')
  and not has_function_privilege('nfc_resolver_executor','nfc_private.resolve_plate_effective(text)','EXECUTE'),'Executor: so as duas funcoes publicas');
select ok(not has_function_privilege(r,'nfc_private.resolve_plate_identity_image(text,text,text)','EXECUTE'),r||' nao executa a funcao de imagem')
  from unnest(array['anon','authenticated','service_role']) r;
select ok(not has_table_privilege('nfc_resolver_executor',t,'SELECT'),'Executor sem leitura direta de '||t)
  from unnest(array['public.nfc_menu_publications','public.nfc_menu_publication_location_identities','public.nfc_identity_assets','storage.objects']) t;
select ok(has_column_privilege('nfc_resolver_owner','public.nfc_plate_configurations','location_id','SELECT'),'Dono do resolvedor le a unidade da configuracao');
select ok(not has_column_privilege('nfc_resolver_owner','public.nfc_menus',c,'SELECT'),'Dono do resolvedor NAO le o rascunho: nfc_menus.'||c)
  from unnest(array['profile_asset_id','cover_asset_id','profile_zoom','identity_revision']) c;
select ok(not has_table_privilege('nfc_resolver_owner','public.nfc_menu_location_identities','SELECT'),'Dono do resolvedor NAO le substituicoes do rascunho');
select ok(not has_column_privilege('nfc_resolver_owner','public.nfc_identity_assets',c,'SELECT'),'Dono do resolvedor sem '||c)
  from unnest(array['created_by','width','unreferenced_since']) c;
select ok(not has_table_privilege(r,'nfc_private.identity_storage_readers','SELECT,INSERT,UPDATE,DELETE'),r||' sem acesso ao registro de leitores')
  from unnest(array['authenticated','anon','service_role','nfc_menu_owner','nfc_resolver_owner','nfc_resolver_executor']) r;
select ok((select prosecdef and pg_get_userbyid(proowner)='nfc_identity_storage_owner' and proconfig @> array['search_path=""'] from pg_proc where oid=f::regprocedure),
  'DEFINER do dono do Storage: '||f)
  from unnest(array['nfc_private.is_identity_storage_reader()','nfc_private.identity_object_currently_published(text)']) f;
select is((select string_agg(policyname||':'||cmd, ',' order by policyname) from pg_policies where schemaname='storage' and tablename='objects'
  and policyname like '%reader%'),'nfc_identity_masters_select_reader_published:SELECT','Leitora: somente uma policy de SELECT');

-- ===== Travas da leitora =====
select throws_ok($$insert into public.organization_members(organization_id,user_id) values ('2b300000-0000-4000-8000-000000000001','1b300000-0000-4000-8000-000000000003')$$,
  '23514',null,'Leitora nao recebe vinculo');
select throws_ok($$insert into public.user_global_roles(user_id,role) values ('1b300000-0000-4000-8000-000000000003','ADMIN_ADSCOM')$$,'23514',null,'Leitora nao recebe papel global');
select throws_ok($$insert into nfc_private.identity_storage_readers(user_id) values ('1b300000-0000-4000-8000-000000000002')$$,'23514',null,'Usuario vinculado nao vira leitora');
select throws_ok($$insert into nfc_private.identity_storage_readers(user_id) values ('1b300000-0000-4000-8000-000000000004')$$,'23514',null,'Gravador nao vira leitora');
select throws_ok($$insert into nfc_private.identity_storage_writers(user_id) values ('1b300000-0000-4000-8000-000000000003')$$,'23514',null,'Leitora nao vira gravador');

-- ===== Publicacao: padrao (foto a1 + capa a2) e L1 (foto propria a3, capa oculta); L2 herda =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"1b300000-0000-4000-8000-000000000001","role":"authenticated"}';
create temp table mn(n text, id uuid) on commit drop;
grant all on mn to authenticated;
insert into mn select n, (public.nfc_create_menu('2b300000-0000-4000-8000-000000000001','m30-'||n)->'menu'->>'id')::uuid from unnest(array['MA','ML']) n;
select public.nfc_save_menu_draft(id,1,jsonb_build_object('displayName','Menu '||n,'description',null,'theme','DARK','buttons',
  jsonb_build_array(jsonb_build_object('position',1,'type','WEBSITE','title','Site','destinationUrl','https://m30.example.com/','visible',true)))) from mn;
select public.nfc_save_menu_identity((select id from mn where n='MA'),1,jsonb_build_object('profile',pg_temp.img('5b300000-0000-4000-8000-0000000000a1',0.5,0.5,1),
  'cover',pg_temp.img('5b300000-0000-4000-8000-0000000000a2',0.4,0.6,1.5)));
select public.nfc_save_menu_location_identity((select id from mn where n='MA'),'3b300000-0000-4000-8000-000000000001',0,jsonb_build_object(
  'profile',jsonb_build_object('mode','REPLACE','image',pg_temp.img('5b300000-0000-4000-8000-0000000000a3',0.2,0.3,2)),'cover',jsonb_build_object('mode','HIDE')));
select public.nfc_publish_menu((select id from mn where n='MA'),2,0,0,2,1,'m30-pub-ma');
reset role;
-- Menu antigo: publicacao anterior ao M2.1 (sem identidade), inserida diretamente.
insert into public.nfc_menu_publications(id,organization_id,menu_id,revision,draft_revision,display_name,description,theme,button_count,
  draft_updated_at,draft_updated_by,idempotency_key,request_hash,created_by,scope_revision)
select '6b300000-0000-4000-8000-000000000001','2b300000-0000-4000-8000-000000000001',id,1,2,'Menu ML',null,'LIGHT',1,now(),
  '1b300000-0000-4000-8000-000000000002','m30-legacy',repeat('0',64),'1b300000-0000-4000-8000-000000000002',0 from mn where n='ML';
insert into public.nfc_menu_publication_buttons(organization_id,publication_id,position,button_type,title,destination_url,visible)
values ('2b300000-0000-4000-8000-000000000001','6b300000-0000-4000-8000-000000000001',1,'WEBSITE','Site','https://m30.example.com/',true);
update public.nfc_menus set current_publication_id='6b300000-0000-4000-8000-000000000001', publication_revision=1 where id=(select id from mn where n='ML');
set local role authenticated;
set local request.jwt.claims = '{"sub":"1b300000-0000-4000-8000-000000000001","role":"authenticated"}';
select public.nfc_configure_plate_menu(p::uuid,0,(select id from mn where n=k),'m30-assoc-'||right(p,1)) from (values
  ('4b300000-0000-4000-8000-000000000001','MA'),('4b300000-0000-4000-8000-000000000002','MA'),('4b300000-0000-4000-8000-000000000003','MA'),
  ('4b300000-0000-4000-8000-000000000004','ML'),('4b300000-0000-4000-8000-000000000005','MA'),('4b300000-0000-4000-8000-000000000006','MA')) t(p,k);
select public.nfc_activate_plate(p::uuid,'PREPARED',1,'m30-act-'||right(p,1)) from unnest(array['4b300000-0000-4000-8000-000000000001',
  '4b300000-0000-4000-8000-000000000002','4b300000-0000-4000-8000-000000000003','4b300000-0000-4000-8000-000000000004','4b300000-0000-4000-8000-000000000005']) p;
reset role;

-- ===== Resolvedor: identidade EFETIVA so do publicado (chamadas COMO nfc_resolver_executor) =====
-- O executor nao tem acesso ao schema das funcoes do pgTAP: a consulta roda como executor e a asseracao fora dele.
create function pg_temp.x(q text) returns jsonb language plpgsql as $f$
declare r jsonb;
begin
  set local role nfc_resolver_executor;
  execute q into r;
  reset role;
  return r;
end $f$;
create function pg_temp.rp(code text) returns jsonb language sql as $f$ select pg_temp.x(format('select nfc_private.resolve_plate(%L)', code)) $f$;
create function pg_temp.ri(code text, part text, version text) returns jsonb language sql as $f$
  select pg_temp.x(format('select nfc_private.resolve_plate_identity_image(%L,%L,%L)', code, part, version)) $f$;
select is(pg_temp.x($q$select to_jsonb(current_user::text)$q$), '"nfc_resolver_executor"'::jsonb, 'Consultas abaixo executadas como nfc_resolver_executor');
select is(pg_temp.rp('m30AAAAAAAAAAAAAAAAAAQ')->'menu'->'identity',
  jsonb_build_object('profile',jsonb_build_object('version',pg_temp.v('3'),'framing',jsonb_build_object('focusX',0.2,'focusY',0.3,'zoom',2)),'cover',null),
  'Unidade 1: foto propria, capa oculta');
select is(pg_temp.rp('m30BBBBBBBBBBBBBBBBBBQ')->'menu'->'identity',
  jsonb_build_object('profile',jsonb_build_object('version',pg_temp.v('1'),'framing',jsonb_build_object('focusX',0.5,'focusY',0.5,'zoom',1)),
    'cover',jsonb_build_object('version',pg_temp.v('2'),'framing',jsonb_build_object('focusX',0.4,'focusY',0.6,'zoom',1.5))),
  'Unidade 2 (sem substituicao): padrao da mesma publicacao');
select is(pg_temp.rp('m30CCCCCCCCCCCCCCCCCCQ')->'menu'->'identity',pg_temp.rp('m30BBBBBBBBBBBBBBBBBBQ')->'menu'->'identity','Placa sem unidade: padrao');
select is(pg_temp.rp('m30DDDDDDDDDDDDDDDDDDQ')->'menu'->'identity','null'::jsonb,'Publicacao antiga: identidade nula');
select is(pg_temp.rp('m30DDDDDDDDDDDDDDDDDDQ')->>'kind','MENU','Publicacao antiga continua MENU');
select is((select array_agg(k order by k) from jsonb_object_keys(pg_temp.rp('m30BBBBBBBBBBBBBBBBBBQ')->'menu') k),
  array['accent','buttons','description','identity','name','theme'],'Menu publico: chaves exatas (cor do menu: etapa 4)');
select is((select array_agg(k order by k) from jsonb_object_keys(pg_temp.rp('m30BBBBBBBBBBBBBBBBBBQ')) k),array['kind','menu'],'Decisao publica sem bloco privado');
select ok(pg_temp.rp('m30AAAAAAAAAAAAAAAAAAQ')::text !~ '2b300000|5b300000|3b300000|master|nfc-identity','Sem IDs internos, unidade ou caminhos na resposta publica');
select is(pg_temp.rp('m30FFFFFFFFFFFFFFFFFFQ'),'{"kind":"UNAVAILABLE"}'::jsonb,'Placa preparada: indisponivel');

-- ===== Funcao de imagem: so a imagem efetiva da publicacao vigente =====
select is(pg_temp.ri('m30AAAAAAAAAAAAAAAAAAQ','PROFILE',pg_temp.v('3')),
  jsonb_build_object('object','2b300000-0000-4000-8000-000000000001/5b300000-0000-4000-8000-0000000000a3/master.webp','format','webp','sha256',repeat('3',64)),
  'Unidade 1: foto propria entregue ao servidor');
select is(pg_temp.ri(c,p,v),null,d) from (values
  ('m30AAAAAAAAAAAAAAAAAAQ','PROFILE',pg_temp.v('1'),'Unidade 1: foto do padrao NAO e a efetiva'),
  ('m30AAAAAAAAAAAAAAAAAAQ','COVER',pg_temp.v('2'),'Unidade 1: capa oculta nao e entregue'),
  ('m30BBBBBBBBBBBBBBBBBBQ','PROFILE',pg_temp.v('3'),'Unidade 2: foto de outra unidade nao e entregue'),
  ('m30BBBBBBBBBBBBBBBBBBQ','PROFILE','zzzz','Versao malformada'),
  ('m30BBBBBBBBBBBBBBBBBBQ','LOGO',pg_temp.v('1'),'Parte desconhecida'),
  ('m30DDDDDDDDDDDDDDDDDDQ','PROFILE',pg_temp.v('1'),'Publicacao antiga: sem imagem'),
  ('m30FFFFFFFFFFFFFFFFFFQ','PROFILE',pg_temp.v('1'),'Placa preparada: sem imagem'),
  ('naoexisteAAAAAAAAAAAAQ','PROFILE',pg_temp.v('1'),'Codigo inexistente'),
  ('curto','PROFILE',pg_temp.v('1'),'Codigo malformado')) t(c,p,v,d);
select is(pg_temp.ri('m30BBBBBBBBBBBBBBBBBBQ','COVER',pg_temp.v('2'))->>'object',
  '2b300000-0000-4000-8000-000000000001/5b300000-0000-4000-8000-0000000000a2/master.webp','Unidade 2: capa padrao entregue');

-- ===== Rascunho muda: o publico nao muda; bloqueio e republicacao revogam na hora =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"1b300000-0000-4000-8000-000000000002","role":"authenticated"}';
select public.nfc_save_menu_location_identity((select id from mn where n='MA'),'3b300000-0000-4000-8000-000000000001',1,jsonb_build_object(
  'profile',jsonb_build_object('mode','INHERIT'),'cover',jsonb_build_object('mode','INHERIT')));
select public.nfc_save_menu_identity((select id from mn where n='MA'),2,jsonb_build_object('profile',pg_temp.img('5b300000-0000-4000-8000-0000000000a5',0.5,0.5,1),
  'cover',pg_temp.img('5b300000-0000-4000-8000-0000000000a4',0.5,0.5,1)));
reset role;
select is(pg_temp.rp('m30AAAAAAAAAAAAAAAAAAQ')->'menu'->'identity'->'profile'->>'version',pg_temp.v('3'),'Rascunho alterado: publico continua com a publicacao');
select is(pg_temp.ri('m30AAAAAAAAAAAAAAAAAAQ','PROFILE',pg_temp.v('5')),null,'Imagem so do rascunho nunca e entregue');
set local role authenticated;
set local request.jwt.claims = '{"sub":"1b300000-0000-4000-8000-000000000001","role":"authenticated"}';
select public.nfc_block_plate('4b300000-0000-4000-8000-000000000005','m30-block-5','Golpe reportado na placa');
reset role;
select is(pg_temp.ri('m30EEEEEEEEEEEEEEEEEEQ','PROFILE',pg_temp.v('1')),null,'Placa bloqueada: sem imagem');
select is(pg_temp.rp('m30EEEEEEEEEEEEEEEEEEQ'),'{"kind":"UNAVAILABLE"}'::jsonb,'Placa bloqueada: indisponivel');

-- ===== Leitora: somente objetos de publicacoes VIGENTES =====
set local role authenticated;
set local request.jwt.claims = '{"sub":"1b300000-0000-4000-8000-000000000003","role":"authenticated"}';
select ok(nfc_private.is_identity_storage_reader(),'Leitora reconhecida');
select is((select array_agg(split_part(name,'/',2) order by split_part(name,'/',2)) from storage.objects where bucket_id='nfc-identity-masters'),
  (select array_agg(asset order by asset) from (select asset from existing_reader_assets union all
    select unnest(array['5b300000-0000-4000-8000-0000000000a1','5b300000-0000-4000-8000-0000000000a2','5b300000-0000-4000-8000-0000000000a3'])) expected),
  'Leitora le so imagens da publicacao vigente (padrao e unidade); nao le rascunho, orfao nem outras');
select throws_ok($$insert into storage.objects(bucket_id,name,owner_id) values ('nfc-identity-masters',
  '2b300000-0000-4000-8000-000000000001/5b300000-0000-4000-8000-0000000000ee/master.webp','1b300000-0000-4000-8000-000000000003')$$,'42501',null,'Leitora nao grava');
select is((select count(*)::int from storage.objects where bucket_id='nfc-identity-masters' and name like '%a3/master.webp' and owner_id is not null),1,'Leitora ve a foto da unidade publicada');
select is((select count(*)::int from public.organizations),0,'Leitora nao le empresas');
select is((select count(*)::int from public.nfc_menu_publications),0,'Leitora nao le publicacoes');
reset role;
-- Republicacao: L1 volta a herdar e o padrao troca a foto (a5) e a capa (a4) => a1, a2 e a3 deixam a publicacao vigente.
set local role authenticated;
set local request.jwt.claims = '{"sub":"1b300000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((public.nfc_publish_menu((select id from mn where n='MA'),2,1,(select scope_revision from public.nfc_menus where id=(select id from mn where n='MA')),3,2,'m30-pub-ma-2'))->>'outcome',
  'COMMITTED','Republicacao');
reset role;
select is(pg_temp.ri('m30AAAAAAAAAAAAAAAAAAQ','PROFILE',pg_temp.v('3')),null,'Republicacao: versao anterior revogada na hora');
select is(pg_temp.ri('m30AAAAAAAAAAAAAAAAAAQ','PROFILE',pg_temp.v('5'))->>'sha256',repeat('5',64),'Republicacao: nova foto entregue');
set local role authenticated;
set local request.jwt.claims = '{"sub":"1b300000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select array_agg(split_part(name,'/',2) order by split_part(name,'/',2)) from storage.objects where bucket_id='nfc-identity-masters'),
  (select array_agg(asset order by asset) from (select asset from existing_reader_assets union all
    select unnest(array['5b300000-0000-4000-8000-0000000000a4','5b300000-0000-4000-8000-0000000000a5'])) expected),'Leitora deixa de ler imagens fora da publicacao vigente');
set local request.jwt.claims = '{"sub":"1b300000-0000-4000-8000-000000000005","role":"authenticated"}';
select is((select count(*)::int from storage.objects where bucket_id='nfc-identity-masters'),0,'CLIENTE B continua sem ler as mestres de A');
reset role;

select * from finish();
rollback;
