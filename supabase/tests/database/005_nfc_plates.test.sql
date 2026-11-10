-- SOMENTE LOCAL. Fixtures independentes e rollback, sem alterar testes anteriores.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users(id) values
('15000000-0000-4000-8000-000000000001'),
('15000000-0000-4000-8000-000000000002'),
('15000000-0000-4000-8000-000000000003'),
('15000000-0000-4000-8000-000000000004'),
('15000000-0000-4000-8000-000000000005');
insert into public.organizations(id,name) values
('25000000-0000-4000-8000-000000000001','TESTE NFC A'),
('25000000-0000-4000-8000-000000000002','TESTE NFC B'),
('25000000-0000-4000-8000-000000000003','TESTE NFC SO PLACA');
insert into public.organization_members(organization_id,user_id) values
('25000000-0000-4000-8000-000000000001','15000000-0000-4000-8000-000000000001'),
('25000000-0000-4000-8000-000000000002','15000000-0000-4000-8000-000000000002'),
('25000000-0000-4000-8000-000000000001','15000000-0000-4000-8000-000000000005');
insert into public.user_global_roles(user_id,role) values
('15000000-0000-4000-8000-000000000003','ADMIN_ADSCOM');
insert into public.locations(id,organization_id,name) values
('35000000-0000-4000-8000-000000000001','25000000-0000-4000-8000-000000000001','A1'),
('35000000-0000-4000-8000-000000000002','25000000-0000-4000-8000-000000000002','B1');

-- ADMIN sem membership cadastra placas.
set local request.jwt.claims = '{"sub":"15000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select lives_ok($$insert into public.nfc_plates(organization_id,location_id,public_code) values ('25000000-0000-4000-8000-000000000001','35000000-0000-4000-8000-000000000001','abcdefghijklmnopqrstuQ')$$,'Admin cadastra placa com unidade');
select lives_ok($$insert into public.nfc_plates(organization_id,public_code) values ('25000000-0000-4000-8000-000000000001','ABCDEFGHIJKLMNOPQRSTUw')$$,'Admin cadastra placa sem unidade');
select lives_ok($$insert into public.nfc_plates(organization_id,public_code) values ('25000000-0000-4000-8000-000000000002','0123456789-_abcdefghiA')$$,'Admin cadastra placa em B');
select ok((select id is not null and status = 'PREPARED' and created_at is not null
  and created_by = '15000000-0000-4000-8000-000000000003'
  from public.nfc_plates where public_code = 'abcdefghijklmnopqrstuQ'),'Defaults: UUID, PREPARED, data e autoria do ADMIN');
select lives_ok($$insert into public.nfc_plates(organization_id,public_code) values ('25000000-0000-4000-8000-000000000003','CCCCCCCCCCCCCCCCCCCCCg')$$,'Admin cadastra placa em empresa sem outras dependencias');
select lives_ok($$insert into public.nfc_plates(organization_id,public_code) values ('25000000-0000-4000-8000-000000000001','abcdefghijklmnopqrstuw')$$,'Codigo difere so na caixa do ultimo caractere');
select lives_ok($$insert into public.nfc_plates(organization_id,public_code) values ('25000000-0000-4000-8000-000000000001','ABCDEFGHIJKLMNOPQRSTUQ')$$,'Codigo difere so na caixa e e aceito');
select throws_ok($$insert into public.nfc_plates(organization_id,public_code) values ('25000000-0000-4000-8000-000000000002','abcdefghijklmnopqrstuQ')$$,'23505',null,'Codigo duplicado recusado mesmo em outra empresa');
select throws_ok($$insert into public.nfc_plates(organization_id,location_id,public_code) values ('25000000-0000-4000-8000-000000000002','35000000-0000-4000-8000-000000000001','zzzzzzzzzzzzzzzzzzzzzA')$$,'23503',null,'Unidade de outra empresa recusada ao ADMIN');
select throws_ok($$insert into public.nfc_plates(organization_id,public_code) values ('25000000-0000-4000-8000-000000000099','zzzzzzzzzzzzzzzzzzzzzA')$$,'23503',null,'Empresa inexistente recusada');
select throws_ok($$insert into public.nfc_plates(public_code) values ('zzzzzzzzzzzzzzzzzzzzzA')$$,'23502',null,'Empresa obrigatoria');
select throws_ok($$insert into public.nfc_plates(organization_id) values ('25000000-0000-4000-8000-000000000001')$$,'23502',null,'Codigo obrigatorio');
select throws_ok($$insert into public.nfc_plates(organization_id,public_code) values ('25000000-0000-4000-8000-000000000001','zzzzzzzzzzzzzzzzzzzzz')$$,'23514',null,'21 caracteres recusado');
select throws_ok($$insert into public.nfc_plates(organization_id,public_code) values ('25000000-0000-4000-8000-000000000001','zzzzzzzzzzzzzzzzzzzzzAA')$$,'23514',null,'23 caracteres recusado');
select throws_ok($$insert into public.nfc_plates(organization_id,public_code) values ('25000000-0000-4000-8000-000000000001','zzzzzzzzzzzzzzzzzzzzzB')$$,'23514',null,'Ultimo caractere nao canonico recusado');
select throws_ok($$insert into public.nfc_plates(organization_id,public_code) values ('25000000-0000-4000-8000-000000000001','zzzzzzzzzzzzzzzzzzzz+A')$$,'23514',null,'Alfabeto Base64 padrao recusado');
select throws_ok($$insert into public.nfc_plates(organization_id,public_code) values ('25000000-0000-4000-8000-000000000001','zzzzzzzzzzzzzzzzzzzz=A')$$,'23514',null,'Padding recusado');
select throws_ok($$insert into public.nfc_plates(organization_id,public_code) values ('25000000-0000-4000-8000-000000000001',' zzzzzzzzzzzzzzzzzzzzA')$$,'23514',null,'Espaco recusado');
select throws_ok($$insert into public.nfc_plates(organization_id,public_code) values ('25000000-0000-4000-8000-000000000001','zzzzzzzzzzzzzzzzzzzzzá')$$,'23514',null,'Caractere nao ASCII recusado');
select throws_ok($$insert into public.nfc_plates(id,organization_id,public_code) values (gen_random_uuid(),'25000000-0000-4000-8000-000000000001','yyyyyyyyyyyyyyyyyyyyyA')$$,'42501',null,'Insert nao aceita ID');
select throws_ok($$insert into public.nfc_plates(organization_id,public_code,status) values ('25000000-0000-4000-8000-000000000001','yyyyyyyyyyyyyyyyyyyyyA','ACTIVE')$$,'42501',null,'Insert nao aceita estado');
select throws_ok($$insert into public.nfc_plates(organization_id,public_code,created_by) values ('25000000-0000-4000-8000-000000000001','yyyyyyyyyyyyyyyyyyyyyA','15000000-0000-4000-8000-000000000001')$$,'42501',null,'Insert nao aceita autoria');
select throws_ok($$insert into public.nfc_plates(organization_id,public_code,created_at) values ('25000000-0000-4000-8000-000000000001','yyyyyyyyyyyyyyyyyyyyyA',now())$$,'42501',null,'Insert nao aceita data');
select throws_ok($$update public.nfc_plates set location_id=null where public_code='abcdefghijklmnopqrstuQ'$$,'42501',null,'Nem admin altera unidade');
select throws_ok($$update public.nfc_plates set public_code='xxxxxxxxxxxxxxxxxxxxxA' where public_code='abcdefghijklmnopqrstuQ'$$,'42501',null,'Codigo imutavel');
select throws_ok($$update public.nfc_plates set organization_id='25000000-0000-4000-8000-000000000002' where public_code='abcdefghijklmnopqrstuQ'$$,'42501',null,'Nem admin move tenant');
select throws_ok($$update public.nfc_plates set status='ACTIVE' where public_code='abcdefghijklmnopqrstuQ'$$,'42501',null,'Ativacao fora deste incremento');
select throws_ok($$delete from public.nfc_plates where public_code='abcdefghijklmnopqrstuQ'$$,'42501',null,'Exclusao fisica negada ao admin');
select is((select count(*) from public.nfc_plates where organization_id in ('25000000-0000-4000-8000-000000000001','25000000-0000-4000-8000-000000000002')),5::bigint,'Admin le placas de A e B');
reset role;

-- CLIENTE A.
set local request.jwt.claims = '{"sub":"15000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select is((select count(*) from public.nfc_plates where organization_id='25000000-0000-4000-8000-000000000001'),4::bigint,'A le placas de A');
select is((select count(*) from public.nfc_plates where public_code='0123456789-_abcdefghiA'),0::bigint,'A nao le placa de B por codigo conhecido');
select is((select count(*) from public.nfc_plates where organization_id='25000000-0000-4000-8000-000000000002'),0::bigint,'A nao le placas de B');
select throws_ok($$insert into public.nfc_plates(organization_id,public_code) values ('25000000-0000-4000-8000-000000000001','xxxxxxxxxxxxxxxxxxxxxA')$$,'42501',null,'Cliente nao cadastra placa nem em sua empresa');
select throws_ok($$update public.nfc_plates set location_id=null where public_code='abcdefghijklmnopqrstuQ'$$,'42501',null,'Cliente nao altera unidade');
select throws_ok($$delete from public.nfc_plates where public_code='abcdefghijklmnopqrstuQ'$$,'42501',null,'Cliente nao exclui');
reset role;

-- CLIENTE B.
set local request.jwt.claims = '{"sub":"15000000-0000-4000-8000-000000000002","role":"authenticated"}';
set local role authenticated;
select is((select count(*) from public.nfc_plates where organization_id='25000000-0000-4000-8000-000000000002'),1::bigint,'B le placa de B');
select is((select count(*) from public.nfc_plates where organization_id='25000000-0000-4000-8000-000000000001'),0::bigint,'B nao le placas de A');
reset role;

-- Usuario sem vinculo e anonimo.
set local request.jwt.claims = '{"sub":"15000000-0000-4000-8000-000000000004","role":"authenticated"}';
set local role authenticated;
select is((select count(*) from public.nfc_plates),0::bigint,'Sem vinculo nao le placas');
reset role;
set local request.jwt.claims = '{}';
set local role anon;
select throws_ok($$select * from public.nfc_plates$$,'42501',null,'Anonimo nao le');
select throws_ok($$insert into public.nfc_plates(organization_id,public_code) values ('25000000-0000-4000-8000-000000000001','xxxxxxxxxxxxxxxxxxxxxA')$$,'42501',null,'Anonimo nao cadastra');
reset role;

-- Catalogo e integridade.
select ok((select relrowsecurity from pg_class where oid='public.nfc_plates'::regclass),'RLS habilitada');
select ok(not has_table_privilege('anon','public.nfc_plates','SELECT'),'Anon sem SELECT');
select ok(not has_table_privilege('authenticated','public.nfc_plates','UPDATE'),'Grant UPDATE ausente');
select ok(not has_table_privilege('authenticated','public.nfc_plates','DELETE'),'Grant DELETE ausente');
select ok(not has_table_privilege('authenticated','public.nfc_plates','TRUNCATE'),'Grant TRUNCATE ausente');
select ok(not has_column_privilege('authenticated','public.nfc_plates','status','INSERT'),'Grant de estado ausente');
select ok(not has_column_privilege('authenticated','public.nfc_plates','created_by','INSERT'),'Grant de autoria ausente');
select throws_ok($$delete from public.locations where id='35000000-0000-4000-8000-000000000001'$$,'23503',null,'RESTRICT protege unidade com placa');
select throws_ok($$delete from public.organizations where id='25000000-0000-4000-8000-000000000003'$$,'23503',null,'RESTRICT protege empresa com placa');

-- Revogacoes com o mesmo JWT.
delete from public.organization_members where user_id='15000000-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"sub":"15000000-0000-4000-8000-000000000001","role":"authenticated"}';
set local role authenticated;
select is((select count(*) from public.nfc_plates),0::bigint,'Revogacao do vinculo retira placas');
reset role;
set local request.jwt.claims = '{"sub":"15000000-0000-4000-8000-000000000005","role":"authenticated"}';
set local role authenticated;
select is((select count(*) from public.nfc_plates where organization_id='25000000-0000-4000-8000-000000000001'),4::bigint,'Outro CLIENTE de A preserva leitura');
reset role;
delete from public.user_global_roles where user_id='15000000-0000-4000-8000-000000000003';
set local request.jwt.claims = '{"sub":"15000000-0000-4000-8000-000000000003","role":"authenticated"}';
set local role authenticated;
select is((select count(*) from public.nfc_plates),0::bigint,'Revogacao de admin retira leitura');
select throws_ok($$insert into public.nfc_plates(organization_id,public_code) values ('25000000-0000-4000-8000-000000000001','xxxxxxxxxxxxxxxxxxxxxA')$$,'42501',null,'Admin revogado nao cadastra');
reset role;

-- Autoria sobrevive a exclusao do usuario Auth.
delete from auth.users where id='15000000-0000-4000-8000-000000000003';
select is((select created_by from public.nfc_plates where public_code='abcdefghijklmnopqrstuQ'),'15000000-0000-4000-8000-000000000003'::uuid,'Autoria preservada apos exclusao Auth');
select * from finish();
rollback;
