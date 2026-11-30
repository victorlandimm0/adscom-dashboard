-- SOMENTE LOCAL. Direcao "Chegada" etapa 4 (solucao aprovada em 24/11/2026): cor do menu confirmada no rascunho e
-- congelada na publicacao imutavel; o resolvedor devolve somente o trio da publicacao vigente.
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

insert into auth.users(id) values ('1d000000-0000-4000-8000-00000000000a'), ('1d000000-0000-4000-8000-00000000000b'), ('1d000000-0000-4000-8000-0000000000ad');
insert into public.organizations(id,name) values ('2d000000-0000-4000-8000-00000000000a','TESTE COR A'), ('2d000000-0000-4000-8000-00000000000b','TESTE COR B');
insert into public.organization_members(organization_id,user_id) values
  ('2d000000-0000-4000-8000-00000000000a','1d000000-0000-4000-8000-00000000000a'), ('2d000000-0000-4000-8000-00000000000b','1d000000-0000-4000-8000-00000000000b');
insert into public.user_global_roles(user_id,role) values ('1d000000-0000-4000-8000-0000000000ad','ADMIN_ADSCOM');
insert into public.nfc_plates(id,organization_id,public_code,status,created_by) values
  ('4d000000-0000-4000-8000-0000000000a1','2d000000-0000-4000-8000-00000000000a','corAAAAAAAAAAAAAAAAAAQ','PREPARED','1d000000-0000-4000-8000-0000000000ad');
create temp table res(n text primary key, v jsonb) on commit drop;
grant select, insert on res to authenticated, nfc_resolver_executor;
grant nfc_resolver_executor to postgres with inherit false, set true;
create function pg_temp.draft(theme text, accent jsonb, with_accent boolean default true) returns jsonb language sql as $$
  select jsonb_build_object('displayName','Cafe Cor','description',null,'theme',theme,'buttons',jsonb_build_array(
    jsonb_build_object('position',1,'type','WEBSITE','title','Site','destinationUrl','https://cor.example.com/','visible',true)))
    || case when with_accent then jsonb_build_object('accent', accent) else '{}'::jsonb end $$;
create function pg_temp.trio(c text, o text, i text) returns jsonb language sql as
  $$ select jsonb_build_object('color',c,'onColor',o,'inkColor',i) $$;

-- ===== Funcoes puras e permissoes =====
select ok((select provolatile='i' and not prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid=f::regprocedure), 'Pura e imutavel: '||f)
  from unnest(array['nfc_private.hex_luminance(text)','nfc_private.color_contrast(text,text)','nfc_private.is_menu_accent(text,text,text,text)']) f;
select ok(not has_function_privilege(r,'nfc_private.is_menu_accent(text,text,text,text)','EXECUTE'), r||' sem a validacao direta')
  from unnest(array['anon','authenticated','service_role']) r;
select is(round(nfc_private.color_contrast('#FFFFFF','#000000')::numeric,2), 21.00::numeric, 'Contraste WCAG maximo');
select ok(nfc_private.is_menu_accent(t,c,o,i), d) from (values
  ('LIGHT',null,null,null,'Sem cor = Cobalt ADSCOM'), ('LIGHT','#1558C9','#FFFFFF','#1558C9','Cobalt claro'),
  ('DARK','#572F19','#FFFFFF','#AE5E32','Marrom escuro'), ('LIGHT','#E8C517','#030407','#947E0F','Amarelo com texto escuro')) t(t,c,o,i,d);
select ok(not nfc_private.is_menu_accent(t,c,o,i), d) from (values
  ('LIGHT','#FFD400','#FFFFFF','#8A7300','Branco sobre amarelo (contraste baixo)'), ('LIGHT','#1558C9','#FFFFFF','#F5F5F2','Tinta clara no tema claro'),
  ('DARK','#1558C9','#FFFFFF','#0B1E3F','Tinta escura no tema escuro'), ('LIGHT','#1558C9',null,null,'Trio incompleto'),
  ('LIGHT','#1558c9','#FFFFFF','#1558C9','Minusculas'), ('LIGHT','red','#FFFFFF','#1558C9','Nome de cor'), ('X','#1558C9','#FFFFFF','#1558C9','Tema invalido')) t(t,c,o,i,d);
select ok(not has_column_privilege('authenticated','public.nfc_menus',c,'UPDATE'), 'Cliente sem UPDATE direto em '||c)
  from unnest(array['accent_color','accent_on_color','accent_ink_color']) c;
select ok(has_column_privilege('nfc_resolver_owner','public.nfc_menu_publications',c,'SELECT'), 'Resolvedor le '||c)
  from unnest(array['accent_color','accent_on_color','accent_ink_color']) c;
select ok(not has_column_privilege('nfc_resolver_owner','public.nfc_menus',c,'SELECT'), 'Resolvedor NAO le o rascunho: '||c)
  from unnest(array['accent_color','accent_on_color','accent_ink_color']) c;

-- ===== Rascunho: trio validado, revisao avanca, chave opcional =====
set local request.jwt.claims = '{"sub":"1d000000-0000-4000-8000-00000000000a","role":"authenticated"}';
set local role authenticated;
insert into res values ('menu', public.nfc_create_menu('2d000000-0000-4000-8000-00000000000a','cor-menu'));
select is((public.nfc_save_menu_draft((select (v->'menu'->>'id')::uuid from res where n='menu'),1,pg_temp.draft('LIGHT',pg_temp.trio('#D2232A','#FFFFFF','#D2232A'))))->'menu'->>'draftRevision','2','Cor salva no rascunho');
select throws_ok(format($$ select public.nfc_save_menu_draft(%L,2,%L) $$,(select v->'menu'->>'id' from res where n='menu'), pg_temp.draft('LIGHT',a)),'22023',null,d) from (values
  (pg_temp.trio('#FFD400','#FFFFFF','#8A7300'),'Contraste insuficiente recusado'), (jsonb_build_object('color','#D2232A'),'Trio incompleto recusado'),
  (pg_temp.trio('#D2232A','#FFFFFF','#D2232A') || '{"x":1}','Chave extra recusada'), ('"#D2232A"'::jsonb,'Formato errado recusado')) t(a,d);
select is((public.nfc_save_menu_draft((select (v->'menu'->>'id')::uuid from res where n='menu'),2,pg_temp.draft('LIGHT',null,false)))->'menu'->>'draftRevision','3','Sem a chave: cor mantida');
reset role;
select is((select accent_color||' '||accent_on_color||' '||accent_ink_color from public.nfc_menus where id=(select (v->'menu'->>'id')::uuid from res where n='menu')),'#D2232A #FFFFFF #D2232A','Trio preservado');
select throws_ok($$ select public.nfc_save_menu_draft((select (v->'menu'->>'id')::uuid from res where n='menu'),3,pg_temp.draft('DARK',null,false)) $$,'23514',null,
  'Trocar o tema sem recalcular a cor: o banco recusa (tinta escura no tema escuro)');
set local role authenticated;
select is((public.nfc_menu_draft_status((select (v->'menu'->>'id')::uuid from res where n='menu')))->'draft'->'accent', pg_temp.trio('#D2232A','#FFFFFF','#D2232A'), 'Leitura do rascunho devolve o trio');

-- ===== Publicacao congela o trio; rascunho posterior nao muda o publico =====
select throws_ok(format($$ select public.nfc_publish_menu(%L,2,0,0,1,0,'cor-pub-1') $$,(select v->'menu'->>'id' from res where n='menu')),'PT409',null,'Revisao do rascunho mudou (cor): publicacao recusada');
select is((public.nfc_publish_menu((select (v->'menu'->>'id')::uuid from res where n='menu'),3,0,0,1,0,'cor-pub-1'))->>'outcome','COMMITTED','Publicada com a cor');
reset role;
select is((select accent_color||' '||accent_on_color||' '||accent_ink_color from public.nfc_menu_publications where menu_id=(select (v->'menu'->>'id')::uuid from res where n='menu')),
  '#D2232A #FFFFFF #D2232A','Publicacao copia o trio');
select throws_ok($$ update public.nfc_menu_publications set accent_color = '#000000' where menu_id=(select (v->'menu'->>'id')::uuid from res where n='menu') $$,'23514',null,'Publicacao imutavel');

set local request.jwt.claims = '{"sub":"1d000000-0000-4000-8000-0000000000ad","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_configure_plate_menu('4d000000-0000-4000-8000-0000000000a1',0,(select (v->'menu'->>'id')::uuid from res where n='menu'),'cor-assoc'))->'current'->>'mode','MENU','Associacao');
select is((public.nfc_activate_plate('4d000000-0000-4000-8000-0000000000a1','PREPARED',1,'cor-act'))->>'outcome','COMMITTED','Ativacao');
select is((public.nfc_save_menu_draft((select (v->'menu'->>'id')::uuid from res where n='menu'),3,pg_temp.draft('LIGHT',pg_temp.trio('#178A78','#030407','#178A78'))))->'menu'->>'draftRevision','4','Nova cor so no rascunho');
reset role;
set local role nfc_resolver_executor;
insert into res values ('pub', nfc_private.resolve_plate('corAAAAAAAAAAAAAAAAAAQ'));
reset role;
select is((select v->'menu'->'accent' from res where n='pub'), pg_temp.trio('#D2232A','#FFFFFF','#D2232A'), 'Resolvedor: trio da publicacao VIGENTE (rascunho ignorado)');

-- Outra empresa nao le nem grava.
set local request.jwt.claims = '{"sub":"1d000000-0000-4000-8000-00000000000b","role":"authenticated"}';
set local role authenticated;
select is((select count(*) from public.nfc_menus where accent_color is not null and organization_id='2d000000-0000-4000-8000-00000000000a'),0::bigint,'Empresa B nao ve a cor da A');
select throws_ok(format($$ select public.nfc_save_menu_draft(%L,4,%L) $$,(select v->'menu'->>'id' from res where n='menu'),pg_temp.draft('LIGHT',null)),'42501',null,'Empresa B nao grava');
reset role;

-- Publicacoes antigas: sem trio (Cobalt), resolvedor devolve accent nulo.
select ok((select count(*) from public.nfc_menu_publications where accent_color is null) > 0, 'Publicacoes anteriores continuam sem cor (Cobalt)');

select * from finish();
rollback;
