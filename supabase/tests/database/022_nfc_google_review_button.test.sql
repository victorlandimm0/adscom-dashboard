-- SOMENTE LOCAL. Incremento 08F.1: botao "Avaliar no Google" (tipo GOOGLE_REVIEW) no rascunho, na publicacao, na
-- ativacao/associacao (estado publico do menu) e no resolvedor. Formatos aprovados pelo usuario em 22/11/2026:
-- https://g.page/r/{codigo}/review e https://search.google.com/local/writereview?placeid={Place ID}.
begin isolation level serializable;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- Foto de perfil obrigatoria (M2.1): fixture identica a dos demais testes, desfeita pelo rollback.
create function pg_temp.m21_give_photo() returns trigger language plpgsql security definer set search_path = '' as $f$
declare asset uuid := gen_random_uuid();
begin
  insert into public.nfc_identity_assets(id, organization_id, master_object, content_sha256, format, width, height, created_by)
  values (asset, new.organization_id, new.organization_id::text || '/' || asset::text || '/master.webp', repeat('f', 64), 'webp', 512, 512, new.created_by);
  update public.nfc_menus m set profile_asset_id = asset, profile_focus_x = 0.5, profile_focus_y = 0.5, profile_zoom = 1 where m.id = new.id;
  return null;
end $f$;
create trigger m21_fixture_photo after insert on public.nfc_menus for each row execute function pg_temp.m21_give_photo();

insert into auth.users(id) values ('1f000000-0000-4000-8000-000000000001'), ('1f000000-0000-4000-8000-000000000003');
insert into public.organizations(id,name) values ('2f000000-0000-4000-8000-000000000001','TESTE GOOGLE 08F1');
insert into public.organization_members(organization_id,user_id) values ('2f000000-0000-4000-8000-000000000001','1f000000-0000-4000-8000-000000000001');
insert into public.user_global_roles(user_id,role) values ('1f000000-0000-4000-8000-000000000003','ADMIN_ADSCOM');
insert into public.nfc_plates(id,organization_id,public_code,status,created_by) values
('4f000000-0000-4000-8000-000000000001','2f000000-0000-4000-8000-000000000001','googAAAAAAAAAAAAAAAAAQ','PREPARED','1f000000-0000-4000-8000-000000000003'),
('4f000000-0000-4000-8000-000000000002','2f000000-0000-4000-8000-000000000001','googBBBBBBBBBBBBBBBBBQ','PREPARED','1f000000-0000-4000-8000-000000000003');

create temp table mn(n text primary key, id uuid) on commit drop;
create temp table res(n text primary key, v jsonb) on commit drop;
grant select, insert on mn to authenticated;
grant select, insert on res to nfc_resolver_executor;
grant nfc_resolver_executor to postgres with inherit false, set true;
create function pg_temp.button(p int, t text, ti text, u text, v boolean) returns jsonb language sql as
  $$ select jsonb_build_object('position',p,'type',t,'title',ti,'destinationUrl',u,'visible',v) $$;
create function pg_temp.draft(name text, buttons jsonb) returns jsonb language sql as
  $$ select jsonb_build_object('displayName',name,'description',null,'theme','LIGHT','buttons',buttons) $$;

-- ===== Validador: funcao privada, imutavel, sem PUBLIC, somente para os donos tecnicos =====
select ok((select provolatile='i' and not prosecdef and pg_get_userbyid(proowner)='postgres' and proconfig @> array['search_path=""']
  from pg_proc where oid='nfc_private.is_google_review_url(text)'::regprocedure),'Validador: IMMUTABLE, INVOKER, search_path vazio');
select ok(has_function_privilege(r,'nfc_private.is_google_review_url(text)','EXECUTE'),'Validador para '||r)
  from unnest(array['nfc_menu_owner','nfc_configuration_owner','nfc_lifecycle_owner','nfc_resolver_owner']) r;
select ok(not has_function_privilege(r,'nfc_private.is_google_review_url(text)','EXECUTE'),'Validador fora de '||r)
  from unnest(array['authenticated','anon','service_role','nfc_resolver_executor']) r;
select ok(not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
  where p.oid='nfc_private.is_google_review_url(text)'::regprocedure and a.grantee = 0),'PUBLIC sem EXECUTE no validador');
select ok(nfc_private.is_google_review_url(u),'Aceito: '||u) from unnest(array[
  'https://g.page/r/CQ6Nn3-3uKAmEBM/review', 'https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4']) u;
select ok(not coalesce(nfc_private.is_google_review_url(u), false),'Recusado: '||coalesce(u,'null')) from unnest(array[
  'http://g.page/r/CQ6Nn3-3uKAmEBM/review', 'https://g.page/r/CQ6Nn3-3uKAmEBM', 'https://g.page/r/CQ6Nn3-3uKAmEBM/review?x=1',
  'https://g.page/r/curto/review', 'https://g.page.evil.example/r/CQ6Nn3-3uKAmEBM/review',
  'https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4&hl=pt',
  'https://www.google.com/search?q=cafe', 'https://www.google.com/maps/place/Cafe', 'https://maps.app.goo.gl/abcdefghij', '', null]) u;

-- ===== Rascunho (ADMIN): Google aceito no formato aprovado; tudo o mais recusado =====
set local request.jwt.claims = '{"sub":"1f000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
insert into mn select n, ((public.nfc_create_menu('2f000000-0000-4000-8000-000000000001','g-create-'||n))->'menu'->>'id')::uuid
  from (values ('MG'),('MO')) t(n);
select is((public.nfc_save_menu_draft((select id from mn where n='MG'),1,pg_temp.draft('Cafe Google', jsonb_build_array(
  pg_temp.button(1,'GOOGLE_REVIEW',null,null,false), pg_temp.button(2,'WEBSITE','Site','https://site.example.com/',true)))))->'menu'->>'draftRevision','2',
  'Google oculto e incompleto aceito no rascunho (D3)');
select throws_ok(format($$ select public.nfc_save_menu_draft(%L,2,%L) $$, (select id from mn where n='MG'), pg_temp.draft('X', b)),'22023',null,d)
  from (values
    (jsonb_build_array(pg_temp.button(1,'GOOGLE_REVIEW','Avalie','https://g.page/r/CQ6Nn3-3uKAmEBM/review',true)),'Google com titulo (rotulo padronizado)'),
    (jsonb_build_array(pg_temp.button(1,'GOOGLE_REVIEW',null,'https://www.google.com/search?q=cafe',true)),'Google com busca generica'),
    (jsonb_build_array(pg_temp.button(1,'GOOGLE_REVIEW',null,'https://site.example.com/',true)),'Google com link qualquer'),
    (jsonb_build_array(pg_temp.button(1,'WEBSITE','Site','https://site.example.com/',true), pg_temp.button(2,'GOOGLE_REVIEW',null,null,true)),'Google visivel fora da posicao 1'),
    (jsonb_build_array(pg_temp.button(1,'GOOGLE_REVIEW',null,null,false), pg_temp.button(2,'GOOGLE_REVIEW',null,null,false)),'Dois Google no menu'),
    (jsonb_build_array(pg_temp.button(1,'WHATSAPP',null,null,false)),'WhatsApp continua indisponivel')) t(b,d);
select is((select draft_revision from public.nfc_menus where id=(select id from mn where n='MG')),2::bigint,'Recusas nao alteram o rascunho');
-- Publicacao exige Google completo, inclusive oculto.
select throws_ok(format($$ select public.nfc_publish_menu(%L,2,0,0,1,0,'g-pub-incompleto') $$, (select id from mn where n='MG')),'PT422',null,
  'Google oculto sem link impede a publicacao');
select is((public.nfc_save_menu_draft((select id from mn where n='MG'),2,pg_temp.draft('Cafe Google', jsonb_build_array(
  pg_temp.button(1,'GOOGLE_REVIEW',null,'https://g.page/r/CQ6Nn3-3uKAmEBM/review',true), pg_temp.button(2,'WEBSITE','Site','https://site.example.com/',true),
  pg_temp.button(3,'FOOD_MENU','Cardapio','https://oculto.example.com/',false)))))->'menu'->>'draftRevision','3','Google visivel na posicao 1');
select is((public.nfc_publish_menu((select id from mn where n='MG'),3,0,0,1,0,'g-pub-mg'))->>'outcome','COMMITTED','Publicacao com Google');
select is((public.nfc_save_menu_draft((select id from mn where n='MO'),1,pg_temp.draft('Somente Google', jsonb_build_array(
  pg_temp.button(1,'GOOGLE_REVIEW',null,'https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4',true)))))->'menu'->>'draftRevision','2',
  'Menu somente com Google (formato Place ID)');
select is((public.nfc_publish_menu((select id from mn where n='MO'),2,0,0,1,0,'g-pub-mo'))->>'outcome','COMMITTED','Google conta como botao utilizavel');
reset role;
select is((select string_agg(b.position||':'||b.button_type||':'||coalesce(b.title,'null')||':'||b.visible, ',' order by b.position)
  from public.nfc_menu_publication_buttons b join public.nfc_menus m on m.current_publication_id=b.publication_id where m.id=(select id from mn where n='MG')),
  '1:GOOGLE_REVIEW:null:true,2:WEBSITE:Site:true,3:FOOD_MENU:Cardapio:false','Snapshot imutavel com o Google sem titulo');

-- ===== Associacao e ativacao: o Google torna o menu utilizavel =====
set local request.jwt.claims = '{"sub":"1f000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_configure_plate_menu(p::uuid,0,(select id from mn where n=k),'g-assoc-'||k))->'current'->>'mode','MENU','Associacao '||k)
  from (values ('4f000000-0000-4000-8000-000000000001','MG'),('4f000000-0000-4000-8000-000000000002','MO')) t(p,k);
select is((public.nfc_activate_plate(p::uuid,'PREPARED',1,'g-act-'||p))->>'outcome','COMMITTED','Ativacao '||p)
  from unnest(array['4f000000-0000-4000-8000-000000000001','4f000000-0000-4000-8000-000000000002']) p;
reset role;

-- ===== Resolvedor: Google primeiro, sem titulo, somente da publicacao vigente =====
set local role nfc_resolver_executor;
insert into res values ('MG', nfc_private.resolve_plate('googAAAAAAAAAAAAAAAAAQ')), ('MO', nfc_private.resolve_plate('googBBBBBBBBBBBBBBBBBQ'));
reset role;
select is((select v->'menu'->'buttons' from res where n='MG'), jsonb_build_array(
  jsonb_build_object('type','GOOGLE_REVIEW','title',null,'url','https://g.page/r/CQ6Nn3-3uKAmEBM/review'),
  jsonb_build_object('type','WEBSITE','title','Site','url','https://site.example.com/')),'Google primeiro e sem titulo; oculto fora');
select is((select v->'menu'->'buttons'->0->>'type' from res where n='MO'),'GOOGLE_REVIEW','Menu somente com Google e servido');

-- Bloqueio do destino Google: some do publico na hora, sem alterar a publicacao.
set local request.jwt.claims = '{"sub":"1f000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_block_destination('2f000000-0000-4000-8000-000000000001','https://g.page/r/CQ6Nn3-3uKAmEBM/review','g-blk','Golpe reportado no destino'))#>>'{block,affectedPlatesAtApply}',
  '1','Bloqueio do link Google conta a placa em MENU');
select is((public.nfc_block_destination('2f000000-0000-4000-8000-000000000001','https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4','g-blk-2','Golpe reportado no destino'))#>>'{block,affectedPlatesAtApply}',
  '1','Bloqueio do link Place ID conta a placa em MENU');
reset role;
set local role nfc_resolver_executor;
insert into res values ('MG-blk', nfc_private.resolve_plate('googAAAAAAAAAAAAAAAAAQ')), ('MO-blk', nfc_private.resolve_plate('googBBBBBBBBBBBBBBBBBQ'));
reset role;
select is((select v->'menu'->'buttons' from res where n='MG-blk'), jsonb_build_array(jsonb_build_object('type','WEBSITE','title','Site','url','https://site.example.com/')),
  'Google bloqueado some; demais botoes continuam');
select is((select v from res where n='MO-blk'),'{"kind": "UNAVAILABLE"}'::jsonb,'Somente Google bloqueado: indisponivel (neutro)');

select * from finish();
rollback;
