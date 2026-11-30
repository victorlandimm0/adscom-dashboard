-- SOMENTE LOCAL. Incremento 08F.3: Wi-Fi Inteligente por unidade (rascunho cifrado, versoes imutaveis, publicacao atomica
-- e leitura do resolvedor somente da versao vigente). Envelopes FICTICIOS (o banco so valida o formato).
begin isolation level serializable;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create function pg_temp.m21_give_photo() returns trigger language plpgsql security definer set search_path = '' as $f$
declare asset uuid := gen_random_uuid();
begin
  insert into public.nfc_identity_assets(id, organization_id, master_object, content_sha256, format, width, height, created_by)
  values (asset, new.organization_id, new.organization_id::text || '/' || asset::text || '/master.webp', repeat('f', 64), 'webp', 512, 512, new.created_by);
  update public.nfc_menus m set profile_asset_id = asset, profile_focus_x = 0.5, profile_focus_y = 0.5, profile_zoom = 1 where m.id = new.id;
  return null;
end $f$;
create trigger m21_fixture_photo after insert on public.nfc_menus for each row execute function pg_temp.m21_give_photo();

-- Usuarios: A (membro da empresa A), B (membro da empresa B), admin global.
insert into auth.users(id) values ('1f000000-0000-4000-8000-00000000000a'), ('1f000000-0000-4000-8000-00000000000b'), ('1f000000-0000-4000-8000-0000000000ad');
insert into public.organizations(id,name) values ('2f000000-0000-4000-8000-00000000000a','TESTE WIFI A'), ('2f000000-0000-4000-8000-00000000000b','TESTE WIFI B');
insert into public.organization_members(organization_id,user_id) values
  ('2f000000-0000-4000-8000-00000000000a','1f000000-0000-4000-8000-00000000000a'), ('2f000000-0000-4000-8000-00000000000b','1f000000-0000-4000-8000-00000000000b');
insert into public.user_global_roles(user_id,role) values ('1f000000-0000-4000-8000-0000000000ad','ADMIN_ADSCOM');
insert into public.locations(id,organization_id,name) values
  ('3f000000-0000-4000-8000-0000000000a1','2f000000-0000-4000-8000-00000000000a','Unidade A1'),
  ('3f000000-0000-4000-8000-0000000000a2','2f000000-0000-4000-8000-00000000000a','Unidade A2'),
  ('3f000000-0000-4000-8000-0000000000b1','2f000000-0000-4000-8000-00000000000b','Unidade B1');
insert into public.nfc_plates(id,organization_id,location_id,public_code,status,created_by) values
  ('4f000000-0000-4000-8000-0000000000a1','2f000000-0000-4000-8000-00000000000a','3f000000-0000-4000-8000-0000000000a1','wifAAAAAAAAAAAAAAAAAAQ','PREPARED','1f000000-0000-4000-8000-0000000000ad'),
  ('4f000000-0000-4000-8000-0000000000a2','2f000000-0000-4000-8000-00000000000a','3f000000-0000-4000-8000-0000000000a2','wifBBBBBBBBBBBBBBBBBBQ','PREPARED','1f000000-0000-4000-8000-0000000000ad'),
  ('4f000000-0000-4000-8000-0000000000a3','2f000000-0000-4000-8000-00000000000a',null,'wifCCCCCCCCCCCCCCCCCCQ','PREPARED','1f000000-0000-4000-8000-0000000000ad');

create temp table res(n text primary key, v jsonb) on commit drop;
grant select, insert on res to authenticated, nfc_resolver_executor;
grant nfc_resolver_executor to postgres with inherit false, set true;
create function pg_temp.env(tag text) returns jsonb language sql as $$
  select jsonb_build_object('version',1,'keyId','local-1','nonce','AAAAAAAAAAAAAAAA','tag','BBBBBBBBBBBBBBBBBBBBBB','ciphertext',tag) $$;

-- ===== Estrutura e permissoes =====
select ok((select relrowsecurity from pg_class where oid = t::regclass), 'RLS em '||t)
  from unnest(array['public.nfc_location_wifi_drafts','public.nfc_location_wifi_versions']) t;
select ok(not has_table_privilege(r, t, p), r||' sem '||p||' em '||t)
  from unnest(array['anon','authenticated','service_role']) r, unnest(array['public.nfc_location_wifi_drafts','public.nfc_location_wifi_versions']) t,
       unnest(array['INSERT','UPDATE','DELETE']) p;
select ok(not has_table_privilege(r, t, 'SELECT'), r||' sem SELECT em '||t)
  from unnest(array['anon','service_role','nfc_resolver_executor']) r, unnest(array['public.nfc_location_wifi_drafts','public.nfc_location_wifi_versions']) t;
select ok((select prosecdef and pg_get_userbyid(proowner)='nfc_wifi_owner' and proconfig @> array['search_path=""'] from pg_proc where oid=f::regprocedure),
  'Corpo DEFINER do dono exclusivo: '||f) from unnest(array['nfc_private.save_location_wifi_draft(uuid,bigint,boolean,text,jsonb)',
  'nfc_private.publish_location_wifi(uuid,bigint,bigint,text)']) f;
select ok((select rolcanlogin = false and rolbypassrls = false and rolsuper = false from pg_roles where rolname='nfc_wifi_owner'), 'Dono sem login nem BYPASSRLS');
select ok((select prosecdef and pg_get_userbyid(proowner)='nfc_resolver_owner' from pg_proc where oid='nfc_private.resolve_plate_wifi(text)'::regprocedure),
  'Leitura publica do dono do resolvedor');
select ok(has_function_privilege('nfc_resolver_executor','nfc_private.resolve_plate_wifi(text)','EXECUTE'), 'Executor le o Wi-Fi publicado');
select ok(not has_function_privilege(r,'nfc_private.resolve_plate_wifi(text)','EXECUTE'), r||' nao le o Wi-Fi pelo resolvedor')
  from unnest(array['anon','authenticated','service_role']) r;
select ok(not has_function_privilege(r,f,'EXECUTE'), r||' sem '||f) from unnest(array['anon','service_role']) r,
  unnest(array['public.nfc_save_location_wifi_draft(uuid,bigint,boolean,text,jsonb)','public.nfc_publish_location_wifi(uuid,bigint,bigint,text)']) f;
select ok(not nfc_private.is_pix_envelope(e), 'Envelope recusado: '||d) from (values
  (pg_temp.env('') ,'ciphertext vazio'), (pg_temp.env('a=b'),'base64 nao canonico'), (pg_temp.env('x') || '{"extra":1}','campo extra'),
  (jsonb_set(pg_temp.env('xx'),'{version}','2'),'versao'), (jsonb_set(pg_temp.env('xx'),'{nonce}','"curto"'),'nonce'),
  ('[]'::jsonb,'nao objeto')) t(e,d);

select ok(not has_table_privilege('nfc_wifi_owner', t, 'SELECT'), 'Dono do Wi-Fi nao le '||t)
  from unnest(array['public.nfc_location_pix_drafts','public.nfc_location_pix_versions','public.nfc_menus','public.nfc_plates']) t;
select ok(not has_table_privilege('nfc_pix_owner', t, 'SELECT'), 'Dono do Pix nao le '||t)
  from unnest(array['public.nfc_location_wifi_drafts','public.nfc_location_wifi_versions']) t;
select ok(not has_function_privilege(r,'nfc_private.is_pix_envelope(jsonb)','EXECUTE'), r||' sem o validador de envelope')
  from unnest(array['anon','authenticated','service_role']) r;

-- ===== Rascunho: membro da propria empresa; revisao monotonica =====
set local request.jwt.claims = '{"sub":"1f000000-0000-4000-8000-00000000000a","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_save_location_wifi_draft('3f000000-0000-4000-8000-0000000000a1',0,true,'WPA',pg_temp.env('cifra1')))->>'revision','1','Primeiro rascunho (revisao 1)');
select throws_ok($$ select public.nfc_save_location_wifi_draft('3f000000-0000-4000-8000-0000000000a1',0,true,'WPA',pg_temp.env('cifra2')) $$,'PT409',null,'Revisao desatualizada recusada');
select is((public.nfc_save_location_wifi_draft('3f000000-0000-4000-8000-0000000000a1',1,true,'OPEN',pg_temp.env('cifra2')))->>'revision','2','Segundo rascunho');
select throws_ok($$ select public.nfc_save_location_wifi_draft('3f000000-0000-4000-8000-0000000000b1',0,true,'WPA',pg_temp.env('x1')) $$,'42501',null,'Unidade de outra empresa: negado');
select throws_ok(format($$ select public.nfc_save_location_wifi_draft('3f000000-0000-4000-8000-0000000000a2',0,true,%L,%L) $$,k,e),'22023',null,d) from (values
  ('WEP',pg_temp.env('x1'),'WEP fora do produto'), ('HIDDEN',pg_temp.env('x1'),'perfil desconhecido'), ('WPA','{"ssid":"x","password":"12345678"}'::jsonb,'dado em claro no lugar do envelope'), ('WPA',null,'sem envelope')) t(k,e,d);
select throws_ok($$ update public.nfc_location_wifi_drafts set enabled = false $$,'42501',null,'Sem UPDATE direto');
select throws_ok($$ insert into public.nfc_location_wifi_versions(organization_id,location_id,version_number,draft_id,draft_revision,enabled,idempotency_key,request_hash,published_by)
  values ('2f000000-0000-4000-8000-00000000000a','3f000000-0000-4000-8000-0000000000a1',1,gen_random_uuid(),1,false,'k','h','1f000000-0000-4000-8000-00000000000a') $$,'42501',null,'Sem INSERT direto de versao');

-- ===== Publicacao atomica com revisoes base e idempotencia =====
select throws_ok($$ select public.nfc_publish_location_wifi('3f000000-0000-4000-8000-0000000000a1',1,0,'wifi-pub-1') $$,'PT409',null,'Rascunho mudou: publicacao recusada');
select is((public.nfc_publish_location_wifi('3f000000-0000-4000-8000-0000000000a1',2,0,'wifi-pub-1'))->>'version','1','Versao 1 publicada');
select is((public.nfc_publish_location_wifi('3f000000-0000-4000-8000-0000000000a1',2,0,'wifi-pub-1'))->>'status','IDEMPOTENT_REPLAY','Reenvio idempotente');
select throws_ok($$ select public.nfc_publish_location_wifi('3f000000-0000-4000-8000-0000000000a1',2,1,'wifi-pub-1') $$,'23505',null,'Mesma chave, outro pedido: conflito');
select throws_ok($$ select public.nfc_publish_location_wifi('3f000000-0000-4000-8000-0000000000a1',2,0,'wifi-pub-x') $$,'PT409',null,'Publicacao base desatualizada');
select is((select count(*) from public.nfc_location_wifi_versions where location_id='3f000000-0000-4000-8000-0000000000a1'),1::bigint,'Membro le as proprias versoes');
reset role;
select is((select v.security||':'||(v.envelope->>'ciphertext')||':'||v.draft_revision from public.nfc_location_wifi_versions v where v.version_number=1
  and v.location_id='3f000000-0000-4000-8000-0000000000a1'),'OPEN:cifra2:2','Versao copia o rascunho confirmado');
select throws_ok($$ update public.nfc_location_wifi_versions set enabled = false $$,'23514',null,'Versao imutavel (ate para o dono do banco)');
select throws_ok($$ delete from public.nfc_location_wifi_drafts $$,'23514',null,'Rascunho nao e apagado');

set local request.jwt.claims = '{"sub":"1f000000-0000-4000-8000-00000000000b","role":"authenticated"}';
set local role authenticated;
select is((select count(*) from public.nfc_location_wifi_drafts) + (select count(*) from public.nfc_location_wifi_versions),0::bigint,'Outra empresa nao ve rascunho nem versoes');
select throws_ok($$ select public.nfc_publish_location_wifi('3f000000-0000-4000-8000-0000000000a1',2,1,'wifi-pub-b') $$,'42501',null,'Outra empresa nao publica');
reset role;

-- ===== Menu publicado, placas associadas e ativas (admin) =====
set local request.jwt.claims = '{"sub":"1f000000-0000-4000-8000-0000000000ad","role":"authenticated"}';
set local role authenticated;
insert into res values ('menu', public.nfc_create_menu('2f000000-0000-4000-8000-00000000000a','wifi-menu'));
select is((public.nfc_save_menu_draft((select (v->'menu'->>'id')::uuid from res where n='menu'),1,jsonb_build_object('displayName','Cafe Wifi','description',null,
  'theme','LIGHT','buttons',jsonb_build_array(jsonb_build_object('position',1,'type','WEBSITE','title','Site','destinationUrl','https://site.example.com/','visible',true)))))
  ->'menu'->>'draftRevision','2','Menu com um botao');
select is((public.nfc_publish_menu((select (v->'menu'->>'id')::uuid from res where n='menu'),2,0,0,1,0,'wifi-menu-pub'))->>'outcome','COMMITTED','Menu publicado');
select is((public.nfc_configure_plate_menu(p::uuid,0,(select (v->'menu'->>'id')::uuid from res where n='menu'),'wifi-assoc-'||p))->'current'->>'mode','MENU','Associacao '||p)
  from unnest(array['4f000000-0000-4000-8000-0000000000a1','4f000000-0000-4000-8000-0000000000a2','4f000000-0000-4000-8000-0000000000a3']) p;
select is((public.nfc_activate_plate(p::uuid,'PREPARED',1,'wifi-act-'||p))->>'outcome','COMMITTED','Ativacao '||p)
  from unnest(array['4f000000-0000-4000-8000-0000000000a1','4f000000-0000-4000-8000-0000000000a2','4f000000-0000-4000-8000-0000000000a3']) p;
-- Rascunho novo NAO muda o publico ate publicar.
select is((public.nfc_save_location_wifi_draft('3f000000-0000-4000-8000-0000000000a1',2,true,'WPA',pg_temp.env('cifra3')))->>'revision','3','Admin edita o rascunho');
reset role;

set local role nfc_resolver_executor;
insert into res values ('A1', nfc_private.resolve_plate_wifi('wifAAAAAAAAAAAAAAAAAAQ')), ('A2', nfc_private.resolve_plate_wifi('wifBBBBBBBBBBBBBBBBBBQ')),
  ('SEM', nfc_private.resolve_plate_wifi('wifCCCCCCCCCCCCCCCCCCQ')), ('MAL', nfc_private.resolve_plate_wifi('x')), ('NULO', nfc_private.resolve_plate_wifi(null));
reset role;
select is((select v->>'security'||':'||(v->'envelope'->>'ciphertext')||':'||(v->>'revision') from res where n='A1'),'OPEN:cifra2:2','Resolvedor: somente a versao VIGENTE (rascunho ignorado)');
select is((select v->>'location' from res where n='A1'),'3f000000-0000-4000-8000-0000000000a1','Resolvedor devolve a unidade da configuracao');
select ok((select v is null from res where n=k), 'Sem Wi-Fi publicado: '||k) from unnest(array['A2','SEM','MAL','NULO']) k;

-- Desativar e publicar = ausencia explicita; bloqueio da placa = sem Wi-Fi.
set local request.jwt.claims = '{"sub":"1f000000-0000-4000-8000-00000000000a","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_save_location_wifi_draft('3f000000-0000-4000-8000-0000000000a1',3,false,'WPA',pg_temp.env('cifra3')))->>'revision','4','Rascunho desativado');
select is((public.nfc_publish_location_wifi('3f000000-0000-4000-8000-0000000000a1',4,1,'wifi-pub-2'))->>'enabled','false','Publicada a desativacao');
reset role;
select is((select (enabled, security, envelope) is not distinct from (false, null::text, null::jsonb) from public.nfc_location_wifi_versions where version_number=2
  and location_id='3f000000-0000-4000-8000-0000000000a1'),true,'Versao desativada sem dados');
set local role nfc_resolver_executor;
insert into res values ('A1-off', nfc_private.resolve_plate_wifi('wifAAAAAAAAAAAAAAAAAAQ'));
reset role;
select ok((select v is null from res where n='A1-off'),'Wi-Fi desativado some do publico');

set local request.jwt.claims = '{"sub":"1f000000-0000-4000-8000-00000000000a","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_save_location_wifi_draft('3f000000-0000-4000-8000-0000000000a1',4,true,'WPA',pg_temp.env('cifra4')))->>'revision','5','Reativado no rascunho');
select is((public.nfc_publish_location_wifi('3f000000-0000-4000-8000-0000000000a1',5,2,'wifi-pub-3'))->>'version','3','Versao 3');
reset role;
set local request.jwt.claims = '{"sub":"1f000000-0000-4000-8000-0000000000ad","role":"authenticated"}';
set local role authenticated;
select ok((public.nfc_block_plate('4f000000-0000-4000-8000-0000000000a1','wifi-blk','Teste de bloqueio do Wi-Fi')) is not null,'Placa bloqueada');
reset role;
set local role nfc_resolver_executor;
insert into res values ('A1-blk', nfc_private.resolve_plate_wifi('wifAAAAAAAAAAAAAAAAAAQ'));
reset role;
select ok((select v is null from res where n='A1-blk'),'Placa bloqueada: sem Wi-Fi');

select * from finish();
rollback;
