-- SOMENTE LOCAL. Identidade do menu, M1: estruturas aditivas (ativos, identidade padrao, substituicoes por unidade),
-- revisoes independentes, RLS/grants minimos, marcacao de referencia (limpeza futura) e compatibilidade com o 08A-08D.
-- Sem upload, Storage, publicacao de identidade, editor ou resolvedor (fora do M1).
begin isolation level serializable;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- Usuarios: 1 CLIENTE A, 2 CLIENTE B, 3 ADMIN sem vinculo, 4 sem vinculo.
insert into auth.users(id) values ('1e000000-0000-4000-8000-000000000001'), ('1e000000-0000-4000-8000-000000000002'),
  ('1e000000-0000-4000-8000-000000000003'), ('1e000000-0000-4000-8000-000000000004');
insert into public.organizations(id,name) values
('2e000000-0000-4000-8000-000000000001','TESTE IDENTIDADE A'), ('2e000000-0000-4000-8000-000000000002','TESTE IDENTIDADE B');
insert into public.organization_members(organization_id,user_id) values
('2e000000-0000-4000-8000-000000000001','1e000000-0000-4000-8000-000000000001'),
('2e000000-0000-4000-8000-000000000002','1e000000-0000-4000-8000-000000000002');
insert into public.user_global_roles(user_id,role) values ('1e000000-0000-4000-8000-000000000003','ADMIN_ADSCOM');
insert into public.locations(id,organization_id,name) values
('3e000000-0000-4000-8000-000000000001','2e000000-0000-4000-8000-000000000001','Loja A1'),
('3e000000-0000-4000-8000-000000000002','2e000000-0000-4000-8000-000000000001','Loja A2'),
('3e000000-0000-4000-8000-000000000003','2e000000-0000-4000-8000-000000000002','Loja B1');
-- Ativos ja processados (o registro pelo pipeline de upload NAO faz parte do M1): A1, A2, A3 em A; B1 em B.
insert into public.nfc_identity_assets(id,organization_id,master_object,content_sha256,format,width,height,created_by) values
('5e000000-0000-4000-8000-000000000001','2e000000-0000-4000-8000-000000000001','2e000000-0000-4000-8000-000000000001/5e000000-0000-4000-8000-000000000001/master.webp',repeat('a',64),'webp',1200,1200,'1e000000-0000-4000-8000-000000000001'),
('5e000000-0000-4000-8000-000000000002','2e000000-0000-4000-8000-000000000001','2e000000-0000-4000-8000-000000000001/5e000000-0000-4000-8000-000000000002/master.webp',repeat('b',64),'webp',1600,900,'1e000000-0000-4000-8000-000000000001'),
('5e000000-0000-4000-8000-000000000003','2e000000-0000-4000-8000-000000000001','2e000000-0000-4000-8000-000000000001/5e000000-0000-4000-8000-000000000003/master.webp',repeat('c',64),'webp',800,800,'1e000000-0000-4000-8000-000000000001'),
('5e000000-0000-4000-8000-000000000004','2e000000-0000-4000-8000-000000000002','2e000000-0000-4000-8000-000000000002/5e000000-0000-4000-8000-000000000004/master.webp',repeat('d',64),'webp',900,900,'1e000000-0000-4000-8000-000000000002');
create temp table mn(n text primary key, id uuid) on commit drop;
grant select, insert on mn to authenticated;
create function pg_temp.img(asset text, fx numeric default 0.5, fy numeric default 0.5, z numeric default 1) returns jsonb
language sql immutable as $$ select jsonb_build_object('assetId', asset, 'framing', jsonb_build_object('focusX', fx, 'focusY', fy, 'zoom', z)) $$;
grant execute on function pg_temp.img(text, numeric, numeric, numeric) to authenticated;

-- ===== Catalogo: RLS, grants minimos e superficie exposta =====
select ok((select bool_and(relrowsecurity) from pg_class where oid in ('public.nfc_identity_assets'::regclass,'public.nfc_menu_location_identities'::regclass)),
  'RLS habilitada nas tabelas novas');
select ok(not has_table_privilege(r,t,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') and not has_any_column_privilege(r,t,'INSERT,UPDATE'),
  r||' sem escrita direta em '||t)
  from unnest(array['public.nfc_identity_assets','public.nfc_menu_location_identities']) t, unnest(array['authenticated','anon','service_role']) r;
select ok(not has_table_privilege(r,t,'SELECT') and not has_any_column_privilege(r,t,'SELECT'),r||' sem leitura de '||t)
  from unnest(array['public.nfc_identity_assets','public.nfc_menu_location_identities']) t, unnest(array['anon','service_role','nfc_resolver_executor']) r;
select ok(has_table_privilege('authenticated','public.nfc_menu_location_identities','SELECT'),'authenticated le substituicoes (via RLS)');
select ok(has_column_privilege('authenticated','public.nfc_identity_assets',c,'SELECT'),'authenticated le '||c||' do ativo')
  from unnest(array['id','organization_id','format','width','height','created_at']) c;
select ok(not has_column_privilege('authenticated','public.nfc_identity_assets',c,'SELECT'),'authenticated NAO le '||c||' (caminho privado/autoria)')
  from unnest(array['master_object','content_sha256','created_by','unreferenced_since']) c;
select ok(not has_any_column_privilege('nfc_menu_owner','public.nfc_identity_assets','INSERT')
  and not has_table_privilege('nfc_menu_owner','public.nfc_identity_assets','DELETE')
  and has_column_privilege('nfc_menu_owner','public.nfc_identity_assets','unreferenced_since','UPDATE')
  and not has_column_privilege('nfc_menu_owner','public.nfc_identity_assets','master_object','UPDATE')
  and not has_column_privilege('nfc_menu_owner','public.nfc_identity_assets','master_object','SELECT'),
  'Dono dos menus: no ativo, so le id/organizacao e marca referencia (sem registrar, apagar ou ver caminho)');
select ok(not has_table_privilege('nfc_menu_owner','public.nfc_menu_location_identities','DELETE'),'Dono dos menus nao apaga substituicoes (voltar a herdar mantem a linha)');
select ok(has_column_privilege('nfc_menu_owner','public.nfc_menus',c,'UPDATE'),'Dono dos menus atualiza '||c)
  from unnest(array['profile_asset_id','cover_asset_id','identity_revision','identity_updated_at','identity_updated_by']) c;
select ok(not has_column_privilege('nfc_configuration_owner','public.nfc_menus',c,'UPDATE'),'Dono de configuracao NAO altera '||c)
  from unnest(array['profile_asset_id','identity_revision']) c;
select ok((select prosecdef and pg_get_userbyid(proowner)='nfc_menu_owner' and proconfig @> array['search_path=""'] from pg_proc where oid=f::regprocedure),
  'Corpo DEFINER do dono dos menus: '||f)
  from unnest(array['nfc_private.save_menu_identity(uuid,bigint,jsonb)','nfc_private.save_menu_location_identity(uuid,uuid,bigint,jsonb)',
    'nfc_private.menu_identity_status(uuid)']) f;
select ok((select not prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid=f::regprocedure),'Wrapper INVOKER: '||f)
  from unnest(array['public.nfc_save_menu_identity(uuid,bigint,jsonb)','public.nfc_save_menu_location_identity(uuid,uuid,bigint,jsonb)',
    'public.nfc_menu_identity_status(uuid)']) f;
select ok(has_function_privilege('authenticated',f,'EXECUTE') and not has_function_privilege('anon',f,'EXECUTE')
  and not has_function_privilege('service_role',f,'EXECUTE') and not has_function_privilege('nfc_resolver_executor',f,'EXECUTE'),'Somente authenticated executa '||f)
  from unnest(array['public.nfc_save_menu_identity(uuid,bigint,jsonb)','public.nfc_save_menu_location_identity(uuid,uuid,bigint,jsonb)',
    'public.nfc_menu_identity_status(uuid)']) f;
select ok(not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f',p.proowner))) a
  where p.proname in ('nfc_save_menu_identity','nfc_save_menu_location_identity','nfc_menu_identity_status','save_menu_identity',
    'save_menu_location_identity','menu_identity_status','track_identity_asset_references','guard_menu_location_identity')
    and a.grantee = 0 and a.privilege_type = 'EXECUTE'),'PUBLIC sem EXECUTE nas funcoes do M1');
-- Compatibilidade: funcoes do 08A-08D preservadas; a publicacao ganhou a base de identidade no M2.1 (019).
select ok(to_regprocedure('public.nfc_publish_menu(uuid,bigint,bigint,bigint,bigint,bigint,text)') is not null
  and to_regprocedure('public.nfc_save_menu_draft(uuid,bigint,jsonb)') is not null
  and to_regprocedure('public.nfc_menu_draft_status(uuid)') is not null,'Funcoes do 08A-08D preservadas');
-- M2.1 acrescentou o snapshot da identidade nas publicacoes (019).
select has_column('public','nfc_menu_publications',c,'Publicacoes com '||c||' desde o M2.1') from unnest(array['profile_asset_id','cover_asset_id','identity_revision']) c;
-- O M1.5 cria o bucket PRIVADO das mestres (coberto em 016); a invariante permanente e: nenhum bucket NFC publico.
select is((select count(*)::int from storage.buckets where id like 'nfc%' and public),0,'Nenhum bucket NFC publico');

-- ===== Integridade (proprietario das tabelas; RLS nao se aplica) =====
insert into public.nfc_menus(id,organization_id,creation_idempotency_key,creation_request_hash,created_by,updated_by,draft_updated_by) values
('6e000000-0000-4000-8000-000000000009','2e000000-0000-4000-8000-000000000001','idt-raw',repeat('0',64),'1e000000-0000-4000-8000-000000000003','1e000000-0000-4000-8000-000000000003','1e000000-0000-4000-8000-000000000003');
select is((select (identity_revision, profile_asset_id is null, cover_asset_id is null, identity_updated_by is null)::text from public.nfc_menus
  where id='6e000000-0000-4000-8000-000000000009'),'(1,t,t,t)','Menu novo: identidade revisao 1, sem foto/capa, nunca salva');
select throws_ok($$update public.nfc_menus set profile_asset_id='5e000000-0000-4000-8000-000000000004', profile_focus_x=0.5, profile_focus_y=0.5, profile_zoom=1
  where id='6e000000-0000-4000-8000-000000000009'$$,'23503',null,'Foto de outra empresa recusada pela FK composta');
select throws_ok($$update public.nfc_menus set profile_asset_id='5e000000-0000-4000-8000-000000000001' where id='6e000000-0000-4000-8000-000000000009'$$,
  '23514',null,'Foto sem enquadramento recusada');
select throws_ok($$update public.nfc_menus set cover_asset_id='5e000000-0000-4000-8000-000000000002', cover_focus_x=1.01, cover_focus_y=0.5, cover_zoom=1
  where id='6e000000-0000-4000-8000-000000000009'$$,'23514',null,'Foco fora de 0..1 recusado');
select throws_ok($$update public.nfc_menus set cover_asset_id='5e000000-0000-4000-8000-000000000002', cover_focus_x=0.5, cover_focus_y=0.5, cover_zoom=0.9
  where id='6e000000-0000-4000-8000-000000000009'$$,'23514',null,'Zoom menor que 1 recusado');
update public.nfc_menus set identity_revision=3 where id='6e000000-0000-4000-8000-000000000009';
select throws_ok($$update public.nfc_menus set identity_revision=2 where id='6e000000-0000-4000-8000-000000000009'$$,'23514',null,'Revisao de identidade nao regride');
select throws_ok($$insert into public.nfc_menu_location_identities(organization_id,menu_id,location_id,created_by,updated_by)
  values ('2e000000-0000-4000-8000-000000000001','6e000000-0000-4000-8000-000000000009','3e000000-0000-4000-8000-000000000003',
  '1e000000-0000-4000-8000-000000000003','1e000000-0000-4000-8000-000000000003')$$,'23503',null,'Unidade de outra empresa recusada pela FK composta');
select throws_ok($$insert into public.nfc_menu_location_identities(organization_id,menu_id,location_id,profile_mode,created_by,updated_by)
  values ('2e000000-0000-4000-8000-000000000001','6e000000-0000-4000-8000-000000000009','3e000000-0000-4000-8000-000000000001','HIDE',
  '1e000000-0000-4000-8000-000000000003','1e000000-0000-4000-8000-000000000003')$$,'23514',null,'Foto nao pode ser ocultada');
select throws_ok($$insert into public.nfc_menu_location_identities(organization_id,menu_id,location_id,profile_mode,created_by,updated_by)
  values ('2e000000-0000-4000-8000-000000000001','6e000000-0000-4000-8000-000000000009','3e000000-0000-4000-8000-000000000001','REPLACE',
  '1e000000-0000-4000-8000-000000000003','1e000000-0000-4000-8000-000000000003')$$,'23514',null,'Substituir foto exige imagem');
select throws_ok($$insert into public.nfc_menu_location_identities(organization_id,menu_id,location_id,profile_mode,profile_asset_id,created_by,updated_by)
  values ('2e000000-0000-4000-8000-000000000001','6e000000-0000-4000-8000-000000000009','3e000000-0000-4000-8000-000000000001','REPLACE',
  '5e000000-0000-4000-8000-000000000001','1e000000-0000-4000-8000-000000000003','1e000000-0000-4000-8000-000000000003')$$,'23514',null,
  'Substituir foto exige enquadramento (CHECK sem brecha de NULL)');
select throws_ok($$insert into public.nfc_menu_location_identities(organization_id,menu_id,location_id,cover_mode,cover_asset_id,cover_focus_x,cover_focus_y,cover_zoom,created_by,updated_by)
  values ('2e000000-0000-4000-8000-000000000001','6e000000-0000-4000-8000-000000000009','3e000000-0000-4000-8000-000000000001','HIDE',
  '5e000000-0000-4000-8000-000000000002',0.5,0.5,1,'1e000000-0000-4000-8000-000000000003','1e000000-0000-4000-8000-000000000003')$$,'23514',null,'Ocultar capa nao carrega imagem');
insert into public.nfc_menu_location_identities(organization_id,menu_id,location_id,cover_mode,created_by,updated_by)
  values ('2e000000-0000-4000-8000-000000000001','6e000000-0000-4000-8000-000000000009','3e000000-0000-4000-8000-000000000002','HIDE',
  '1e000000-0000-4000-8000-000000000003','1e000000-0000-4000-8000-000000000003');
select throws_ok($$delete from public.nfc_menu_location_identities where menu_id='6e000000-0000-4000-8000-000000000009'$$,'23514',null,'Substituicao nao e apagada');
select throws_ok($$update public.nfc_menu_location_identities set revision=0 where menu_id='6e000000-0000-4000-8000-000000000009'$$,'23514',null,'Revisao da unidade nao regride');
select throws_ok($$update public.nfc_menu_location_identities set location_id='3e000000-0000-4000-8000-000000000001' where menu_id='6e000000-0000-4000-8000-000000000009'$$,
  '23514',null,'Chaves da substituicao imutaveis');
select throws_ok($$delete from public.locations where id='3e000000-0000-4000-8000-000000000002'$$,'23503',null,'Unidade com substituicao nao e excluida (restrict)');
select throws_ok($$insert into public.nfc_identity_assets(organization_id,master_object,content_sha256,format,width,height,created_by)
  values ('2e000000-0000-4000-8000-000000000001','2e000000-0000-4000-8000-000000000002/x/master.webp',repeat('e',64),'webp',10,10,'1e000000-0000-4000-8000-000000000001')$$,
  '23514',null,'Caminho do ativo fora do prefixo da propria empresa recusado');
select throws_ok($$insert into public.nfc_identity_assets(organization_id,master_object,content_sha256,format,width,height,created_by)
  values ('2e000000-0000-4000-8000-000000000001','2e000000-0000-4000-8000-000000000001/../x/master.webp',repeat('e',64),'webp',10,10,'1e000000-0000-4000-8000-000000000001')$$,
  '23514',null,'Caminho com .. recusado');
select throws_ok($$insert into public.nfc_identity_assets(organization_id,master_object,content_sha256,format,width,height,created_by)
  values ('2e000000-0000-4000-8000-000000000001','2e000000-0000-4000-8000-000000000001/x/master.gif',repeat('e',64),'gif',10,10,'1e000000-0000-4000-8000-000000000001')$$,
  '23514',null,'Formato fora do conjunto aprovado recusado');
select ok((select bool_and(unreferenced_since is not null) from public.nfc_identity_assets where organization_id in ('2e000000-0000-4000-8000-000000000001','2e000000-0000-4000-8000-000000000002')),
  'Ativo recem-registrado nasce sem referencia (conta para a limpeza)');

-- ===== Fluxo pelas funcoes =====
set local request.jwt.claims = '{"sub":"1e000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
insert into mn select n, ((public.nfc_create_menu(o::uuid,'idt-create-'||n))->'menu'->>'id')::uuid
  from (values ('MA','2e000000-0000-4000-8000-000000000001'),('MB','2e000000-0000-4000-8000-000000000002')) t(n,o);
reset role;

set local request.jwt.claims = '{"sub":"1e000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select is(public.nfc_menu_identity_status((select id from mn where n='MA')) - 'menuId',
  '{"identityRevision":1,"locationIdentityRevision":0,"profile":null,"cover":null,"locations":[]}'::jsonb,'Leitura inicial: revisao 1, sem foto, sem capa, sem unidades');
select is((public.nfc_save_menu_identity((select id from mn where n='MA'),1,jsonb_build_object('profile',pg_temp.img('5e000000-0000-4000-8000-000000000001',0.4,0.6,1.25),'cover',null)))
  ->'menu'->>'identityRevision','2','CLIENTE A salva a foto padrao (revisao 2)');
select throws_ok($$select public.nfc_save_menu_identity((select id from mn where n='MA'),1,jsonb_build_object('profile',null,'cover',null))$$,'PT409',null,'Base de identidade desatualizada: PT409');
select is((public.nfc_save_menu_draft((select id from mn where n='MA'),1,jsonb_build_object('displayName','Cafe','description',null,'theme','LIGHT','buttons',
  jsonb_build_array(jsonb_build_object('position',1,'type','WEBSITE','title','Site','destinationUrl','https://idt.example.com/','visible',true)))))->'menu'->>'draftRevision','2',
  'Rascunho de botoes salvo com a base ANTIGA (revisoes independentes)');
select is((public.nfc_menu_identity_status((select id from mn where n='MA')))->>'identityRevision','2','Salvar botoes nao altera a revisao de identidade');
select is((public.nfc_menu_identity_status((select id from mn where n='MA')))->'profile',pg_temp.img('5e000000-0000-4000-8000-000000000001',0.4,0.6,1.25),'Foto e enquadramento lidos como gravados');
select ok(not ((public.nfc_menu_identity_status((select id from mn where n='MA')))::text ~ 'master|sha256|objects?'),'Leitura nao expoe caminho privado nem hash');
select throws_ok(format($$select public.nfc_save_menu_identity((select id from mn where n='MA'),2,%L::jsonb)$$, j::text),'22023',null,'Identidade invalida: '||d)
  from (values
    (jsonb_build_object('profile',null),'faltando capa'),
    (jsonb_build_object('profile',null,'cover',null,'extra',1),'chave extra'),
    (jsonb_build_object('profile',pg_temp.img('5e000000-0000-4000-8000-000000000001',1.5,0.5,1),'cover',null),'foco > 1'),
    (jsonb_build_object('profile',pg_temp.img('5e000000-0000-4000-8000-000000000001',0.5,-0.1,1),'cover',null),'foco < 0'),
    (jsonb_build_object('profile',pg_temp.img('5e000000-0000-4000-8000-000000000001',0.5,0.5,0.5),'cover',null),'zoom < 1'),
    (jsonb_build_object('profile',jsonb_build_object('assetId','5e000000-0000-4000-8000-000000000001'),'cover',null),'sem enquadramento'),
    (jsonb_build_object('profile',jsonb_build_object('mode','REPLACE','image',pg_temp.img('5e000000-0000-4000-8000-000000000001')),'cover',null),'forma de substituicao no padrao'),
    (jsonb_build_object('profile',pg_temp.img('nao-uuid'),'cover',null),'assetId invalido'),
    (jsonb_build_object('profile',pg_temp.img('5e000000-0000-4000-8000-000000000004'),'cover',null),'ativo de outra empresa'),
    (jsonb_build_object('profile',pg_temp.img('5e000000-0000-4000-8000-0000000000ff'),'cover',null),'ativo inexistente'),
    (jsonb_build_object('profile',jsonb_build_object('assetId','5e000000-0000-4000-8000-000000000001','framing',jsonb_build_object('focusX','0.5','focusY',0.5,'zoom',1))),'numero como texto')
  ) t(j,d);
-- Substituicoes por unidade: herdar/substituir foto; herdar/substituir/ocultar capa; revisao independente por unidade.
select is((public.nfc_save_menu_location_identity((select id from mn where n='MA'),'3e000000-0000-4000-8000-000000000001',0,
  jsonb_build_object('profile',jsonb_build_object('mode','REPLACE','image',pg_temp.img('5e000000-0000-4000-8000-000000000002')),'cover',jsonb_build_object('mode','HIDE'))))
  ->'identity'->>'revision','1','Unidade A1: foto propria e capa oculta (revisao 1)');
select throws_ok($$select public.nfc_save_menu_location_identity((select id from mn where n='MA'),'3e000000-0000-4000-8000-000000000001',0,
  jsonb_build_object('profile',jsonb_build_object('mode','INHERIT'),'cover',jsonb_build_object('mode','INHERIT')))$$,'PT409',null,'Criar de novo com base 0: PT409');
select is((public.nfc_save_menu_location_identity((select id from mn where n='MA'),'3e000000-0000-4000-8000-000000000002',0,
  jsonb_build_object('profile',jsonb_build_object('mode','INHERIT'),'cover',jsonb_build_object('mode','REPLACE','image',pg_temp.img('5e000000-0000-4000-8000-000000000003',0.5,0.3,1)))))
  ->'identity'->>'revision','1','Unidade A2 independente da A1 (revisao 1)');
select is((public.nfc_menu_identity_status((select id from mn where n='MA')))->>'identityRevision','2','Salvar unidades nao altera a revisao do padrao');
select is((public.nfc_save_menu_location_identity((select id from mn where n='MA'),'3e000000-0000-4000-8000-000000000001',1,
  jsonb_build_object('profile',jsonb_build_object('mode','INHERIT'),'cover',jsonb_build_object('mode','INHERIT'))))->'identity'->>'revision','2',
  'Voltar a herdar tudo: revisao 2, linha mantida');
select is(jsonb_array_length((public.nfc_menu_identity_status((select id from mn where n='MA')))->'locations'),2,'Leitura lista as duas unidades com revisao');
select throws_ok(format($$select public.nfc_save_menu_location_identity((select id from mn where n='MA'),%L::uuid,%s,%L::jsonb)$$, l, b, j::text),'22023',null,'Substituicao invalida: '||d)
  from (values
    ('3e000000-0000-4000-8000-000000000001',2,jsonb_build_object('profile',jsonb_build_object('mode','HIDE'),'cover',jsonb_build_object('mode','INHERIT')),'ocultar foto'),
    ('3e000000-0000-4000-8000-000000000001',2,jsonb_build_object('profile',jsonb_build_object('mode','REPLACE'),'cover',jsonb_build_object('mode','INHERIT')),'substituir sem imagem'),
    ('3e000000-0000-4000-8000-000000000001',2,jsonb_build_object('profile',jsonb_build_object('mode','INHERIT','image',pg_temp.img('5e000000-0000-4000-8000-000000000001')),'cover',jsonb_build_object('mode','INHERIT')),'herdar com imagem'),
    ('3e000000-0000-4000-8000-000000000001',2,jsonb_build_object('profile',jsonb_build_object('mode','INHERIT'),'cover',jsonb_build_object('mode','HIDE','image',pg_temp.img('5e000000-0000-4000-8000-000000000001'))),'ocultar com imagem'),
    ('3e000000-0000-4000-8000-000000000001',2,jsonb_build_object('profile',jsonb_build_object('mode','INHERIT')),'faltando capa'),
    ('3e000000-0000-4000-8000-000000000001',2,jsonb_build_object('profile',jsonb_build_object('mode','INHERIT'),'cover',jsonb_build_object('mode','REPLACE','image',pg_temp.img('5e000000-0000-4000-8000-000000000004'))),'ativo de outra empresa'),
    ('3e000000-0000-4000-8000-000000000003',0,jsonb_build_object('profile',jsonb_build_object('mode','INHERIT'),'cover',jsonb_build_object('mode','INHERIT')),'unidade de outra empresa'),
    ('3e000000-0000-4000-8000-0000000000ff',0,jsonb_build_object('profile',jsonb_build_object('mode','INHERIT'),'cover',jsonb_build_object('mode','INHERIT')),'unidade inexistente')
  ) t(l,b,j,d);
select throws_ok($$select public.nfc_save_menu_location_identity((select id from mn where n='MA'),'3e000000-0000-4000-8000-000000000001',-1,
  jsonb_build_object('profile',jsonb_build_object('mode','INHERIT'),'cover',jsonb_build_object('mode','INHERIT')))$$,'22023',null,'Base negativa: pedido invalido');
-- Escrita direta continua negada.
select throws_ok($$update public.nfc_menus set profile_asset_id=null where id=(select id from mn where n='MA')$$,'42501',null,'CLIENTE sem UPDATE direto da identidade');
select throws_ok($$insert into public.nfc_menu_location_identities(organization_id,menu_id,location_id,created_by,updated_by)
  values ('2e000000-0000-4000-8000-000000000001',(select id from mn where n='MA'),'3e000000-0000-4000-8000-000000000002',auth.uid(),auth.uid())$$,'42501',null,'CLIENTE sem INSERT direto de substituicao');
select throws_ok($$select master_object from public.nfc_identity_assets$$,'42501',null,'CLIENTE nao le o caminho privado do ativo');
select is((select count(*)::int from public.nfc_identity_assets where organization_id='2e000000-0000-4000-8000-000000000002'),0,'CLIENTE A nao ve ativos da empresa B');
select is((select count(*)::int from public.nfc_identity_assets where organization_id='2e000000-0000-4000-8000-000000000001'),3,'CLIENTE A ve os ativos da propria empresa');
reset role;

-- Isolamento: CLIENTE B, usuario sem vinculo e anonimo.
set local request.jwt.claims = '{"sub":"1e000000-0000-4000-8000-000000000002","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_save_menu_identity((select id from mn where n='MA'),2,jsonb_build_object('profile',null,'cover',null))$$,'42501',null,'CLIENTE B nao salva identidade de A');
select throws_ok($$select public.nfc_save_menu_location_identity((select id from mn where n='MA'),'3e000000-0000-4000-8000-000000000002',1,
  jsonb_build_object('profile',jsonb_build_object('mode','INHERIT'),'cover',jsonb_build_object('mode','INHERIT')))$$,'42501',null,'CLIENTE B nao salva unidade de A');
select throws_ok($$select public.nfc_menu_identity_status((select id from mn where n='MA'))$$,'42501',null,'CLIENTE B nao le identidade de A');
select is((select count(*)::int from public.nfc_menu_location_identities where organization_id='2e000000-0000-4000-8000-000000000001'),0,'CLIENTE B nao ve substituicoes de A');
select throws_ok($$select public.nfc_save_menu_identity((select id from mn where n='MB'),1,jsonb_build_object('profile',pg_temp.img('5e000000-0000-4000-8000-000000000001'),'cover',null))$$,
  '22023',null,'CLIENTE B nao usa ativo de A no proprio menu');
select is((public.nfc_save_menu_identity((select id from mn where n='MB'),1,jsonb_build_object('profile',pg_temp.img('5e000000-0000-4000-8000-000000000004'),'cover',null)))->'menu'->>'identityRevision',
  '2','CLIENTE B salva a propria identidade');
reset role;
set local request.jwt.claims = '{"sub":"1e000000-0000-4000-8000-000000000004","role":"authenticated"}';
set local role authenticated;
select throws_ok($$select public.nfc_menu_identity_status((select id from mn where n='MA'))$$,'42501',null,'Sem vinculo: negado');
reset role;
set local role anon;
select throws_ok($$select public.nfc_menu_identity_status('6e000000-0000-4000-8000-000000000009')$$,'42501',null,'Anonimo sem EXECUTE');
reset role;
set local request.jwt.claims = '{"sub":"1e000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_save_menu_identity((select id from mn where n='MA'),2,jsonb_build_object('profile',pg_temp.img('5e000000-0000-4000-8000-000000000001',0.4,0.6,1.25),
  'cover',pg_temp.img('5e000000-0000-4000-8000-000000000002'))))->'menu'->>'identityRevision','3','ADMIN salva identidade de qualquer empresa');
reset role;

-- ===== Marcacao de referencia (base da limpeza de 15 dias) =====
select is((select (unreferenced_since is null)::text from public.nfc_identity_assets where id='5e000000-0000-4000-8000-000000000001'),'true','A1 referenciado pela foto padrao: sem marca');
select is((select (unreferenced_since is null)::text from public.nfc_identity_assets where id='5e000000-0000-4000-8000-000000000003'),'true','A3 referenciado pela capa da A2: sem marca');
set local request.jwt.claims = '{"sub":"1e000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select public.nfc_save_menu_identity((select id from mn where n='MA'),3,jsonb_build_object('profile',pg_temp.img('5e000000-0000-4000-8000-000000000003'),'cover',null));
reset role;
select is((select (unreferenced_since is not null)::text from public.nfc_identity_assets where id='5e000000-0000-4000-8000-000000000001'),'true','A1 perdeu a ultima referencia: marcado');
select is((select (unreferenced_since is not null)::text from public.nfc_identity_assets where id='5e000000-0000-4000-8000-000000000002'),'true','A2 (capa removida, A1 da unidade ja herda): marcado');
select is((select (unreferenced_since is null)::text from public.nfc_identity_assets where id='5e000000-0000-4000-8000-000000000003'),'true','A3 continua referenciado (padrao e unidade): sem marca');
set local request.jwt.claims = '{"sub":"1e000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select public.nfc_save_menu_location_identity((select id from mn where n='MA'),'3e000000-0000-4000-8000-000000000002',1,
  jsonb_build_object('profile',jsonb_build_object('mode','REPLACE','image',pg_temp.img('5e000000-0000-4000-8000-000000000001')),'cover',jsonb_build_object('mode','INHERIT')));
reset role;
select is((select (unreferenced_since is null)::text from public.nfc_identity_assets where id='5e000000-0000-4000-8000-000000000001'),'true','A1 referenciado de novo pela unidade: marca limpa');
select throws_ok($$delete from public.nfc_identity_assets where id='5e000000-0000-4000-8000-000000000001'$$,'23503',null,'Ativo referenciado nao pode ser apagado (restrict)');
select lives_ok($$delete from public.nfc_identity_assets where id='5e000000-0000-4000-8000-000000000002'$$,'Ativo sem referencia pode ser apagado (rotina futura revalida)');

-- M2.1: publicar confirma tambem a identidade revisada (base = identity_revision atual) e exige foto padrao.
set local request.jwt.claims = '{"sub":"1e000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select is((public.nfc_publish_menu((select id from mn where n='MA'),2,0,0,(select identity_revision from public.nfc_menus where id=(select id from mn where n='MA')),(select location_identity_revision from public.nfc_menus where id=(select id from mn where n='MA')),'idt-pub-1'))->>'outcome','COMMITTED','Publicacao com a identidade do rascunho (foto padrao presente)');
reset role;
select is((select identity_revision::int from public.nfc_menus where id=(select id from mn where n='MA')),4,'Publicar nao altera a revisao de identidade');

select * from finish();
rollback;
