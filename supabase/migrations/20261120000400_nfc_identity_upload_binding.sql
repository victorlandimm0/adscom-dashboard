-- V1 NFC, identidade do menu, incremento M1.7 (docs/nfc-identidade-schema.md, secao 14): limites adotados do bucket das
-- mestres e VINCULO entre a descricao declarada pelo gravador e o conteudo armazenado. Aditiva: o corpo do registro e
-- substituido pelo PROPRIO dono tecnico (mesmo dono, mesma ACL, mesmo search_path); policies e privilegios do M1.6 iguais.
-- (1) bucket: teto de 5 MiB para a MESTRE PROCESSADA e somente WebP (formato de saida adotado); a entrada do usuario e
--     limitada no servidor antes do processamento (5 MiB e 4096 px, limites ja aprovados do logotipo);
-- (2) registro: exige md5 e bytes declarados iguais ao eTag e ao tamanho calculados pelo Storage.
begin;

update storage.buckets set file_size_limit = 5242880, allowed_mime_types = array['image/webp']
where id = 'nfc-identity-masters';

grant create on schema nfc_private to nfc_identity_storage_owner;
grant nfc_identity_storage_owner to postgres with inherit false, set true;
set local role nfc_identity_storage_owner;

create or replace function nfc_private.register_identity_asset(target_organization uuid, target_asset uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := nfc_private.request_uid();
  prefix text;
  found_name text;
  found_owner text;
  found_meta jsonb;
  declared jsonb;
  ext text;
  asset_format text;
  existing record;
begin
  if uid is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if current_setting('transaction_isolation') <> 'serializable' then
    raise exception 'serializable required' using errcode = '55000';
  end if;
  if target_organization is null or target_asset is null then raise exception 'invalid request' using errcode = '22023'; end if;
  -- Autorizacao consultada no banco a cada chamada (revogacao vale mesmo com JWT antigo).
  if not nfc_private.can_manage(target_organization) then raise exception 'forbidden' using errcode = '42501'; end if;
  prefix := target_organization::text || '/' || target_asset::text || '/';
  -- Exatamente um objeto do ativo, TOCADO (nova versao da linha) ate o fim da transacao: exclusao concorrente espera e
  -- reavalia a policy (ve o registro) ou, se veio antes, este registro falha por serializacao (erro do proprio PostgreSQL, nunca levantado aqui).
  begin
    update storage.objects o set last_accessed_at = now()
      where o.bucket_id = 'nfc-identity-masters' and o.name in (prefix || 'master.webp', prefix || 'master.png', prefix || 'master.jpg')
      returning o.name, o.owner_id, o.metadata, o.user_metadata into strict found_name, found_owner, found_meta, declared;
  exception when no_data_found or too_many_rows then
    raise exception 'object not registrable' using errcode = '22023';
  end;
  -- Prova de processamento: o objeto foi gravado por um gravador (credencial exclusiva do servidor).
  if found_owner is null or not exists (select 1 from nfc_private.identity_storage_writers w where w.user_id::text = found_owner) then
    raise exception 'object not registrable' using errcode = '22023';
  end if;
  -- Formato pelo Storage (tipo aceito pelo bucket) e coerente com a extensao.
  ext := substring(found_name from '\.([a-z]+)$');
  asset_format := case ext when 'webp' then 'webp' when 'png' then 'png' when 'jpg' then 'jpeg' end;
  if asset_format is null or found_meta ->> 'mimetype' is distinct from 'image/' || asset_format
     or coalesce(found_meta ->> 'size', '') !~ '^[1-9][0-9]*$' then
    raise exception 'object not registrable' using errcode = '22023';
  end if;
  -- Metadados DECLARADOS pelo gravador: so dados descritivos, validados quanto a forma.
  -- Comparacoes NULL-seguras: chave ausente precisa recusar (NULL nao pode virar "valido").
  if jsonb_typeof(declared) is distinct from 'object'
     or jsonb_typeof(declared -> 'sha256') is distinct from 'string' or coalesce(declared ->> 'sha256', '') !~ '^[0-9a-f]{64}$'
     or jsonb_typeof(declared -> 'width') is distinct from 'number' or coalesce(declared ->> 'width', '') !~ '^[1-9][0-9]{0,8}$'
     or jsonb_typeof(declared -> 'height') is distinct from 'number' or coalesce(declared ->> 'height', '') !~ '^[1-9][0-9]{0,8}$' then
    raise exception 'object not registrable' using errcode = '22023';
  end if;
  -- M1.7: a descricao declarada precisa corresponder ao conteudo ARMAZENADO. O Storage calcula o eTag (MD5 do conteudo
  -- num envio unico) e o tamanho; o gravador declara md5 e bytes do que processou. Envio em partes (eTag "md5-N"),
  -- eTag ausente ou qualquer divergencia recusa: falha fechada.
  if jsonb_typeof(declared -> 'md5') is distinct from 'string' or coalesce(declared ->> 'md5', '') !~ '^[0-9a-f]{32}$'
     or jsonb_typeof(declared -> 'bytes') is distinct from 'number' or coalesce(declared ->> 'bytes', '') !~ '^[1-9][0-9]{0,9}$'
     or found_meta ->> 'eTag' is distinct from '"' || (declared ->> 'md5') || '"'
     or found_meta ->> 'size' is distinct from declared ->> 'bytes' then
    raise exception 'object not registrable' using errcode = '22023';
  end if;
  select a.id, a.organization_id, a.master_object, a.format, a.width, a.height into existing
    from public.nfc_identity_assets a where a.id = target_asset;
  if found then
    if existing.organization_id = target_organization and existing.master_object = found_name then
      return jsonb_build_object('outcome', 'IDEMPOTENT_REPLAY', 'asset', jsonb_build_object('id', existing.id,
        'organizationId', existing.organization_id, 'format', existing.format, 'width', existing.width, 'height', existing.height));
    end if;
    raise exception 'asset conflict' using errcode = '22023';
  end if;
  begin
    insert into public.nfc_identity_assets(id, organization_id, master_object, content_sha256, format, width, height, created_by)
    values (target_asset, target_organization, found_name, declared ->> 'sha256', asset_format,
      (declared ->> 'width')::integer, (declared ->> 'height')::integer, uid);
  exception when unique_violation then
    raise exception 'registration conflict' using errcode = 'PT409';
  end;
  return jsonb_build_object('outcome', 'COMMITTED', 'asset', jsonb_build_object('id', target_asset,
    'organizationId', target_organization, 'format', asset_format,
    'width', (declared ->> 'width')::integer, 'height', (declared ->> 'height')::integer));
end $$;

reset role;
revoke create on schema nfc_private from nfc_identity_storage_owner;
revoke nfc_identity_storage_owner from postgres;

commit;
