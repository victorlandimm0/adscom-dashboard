// FIXTURE dos testes LOCAIS (M2.1): a foto de perfil passou a ser obrigatoria em NOVAS publicacoes. Os cenarios do
// 08A-08D publicam menus para testar outras regras (alcance, bloqueios, resolver, editor); antes de publicar, o menu
// recebe uma foto valida da PROPRIA empresa (somente se ainda nao tiver), gravada pelo proprietario do banco local.
// Nenhum arquivo e gravado no Storage: a publicacao referencia o ATIVO registrado. A exigencia da foto, o snapshot e
// a concorrencia da identidade sao testados no pgTAP 019 e nos modulos de identidade.
import assert from "node:assert/strict";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Garante a foto e devolve a identity_revision ATUAL do menu (a base de identidade da publicacao).
export function ensureMenuPhoto(sql, menuId) {
  assert.match(menuId, uuid);
  const output = sql(`do $fixture$
    declare menu record; asset uuid := gen_random_uuid();
    begin
      select id, organization_id, created_by, profile_asset_id into menu from public.nfc_menus where id = '${menuId}';
      if menu.id is not null and menu.profile_asset_id is null then
        insert into public.nfc_identity_assets(id, organization_id, master_object, content_sha256, format, width, height, created_by)
        values (asset, menu.organization_id, menu.organization_id::text || '/' || asset::text || '/master.webp', repeat('f', 64), 'webp', 512, 512, menu.created_by);
        update public.nfc_menus set profile_asset_id = asset, profile_focus_x = 0.5, profile_focus_y = 0.5, profile_zoom = 1 where id = menu.id;
      end if;
    end $fixture$;
    select identity_revision from public.nfc_menus where id = '${menuId}';`).trim().split("\n").filter((line) => /^[0-9]+$/.test(line));
  assert.equal(output.length, 1, "menu da fixture inexistente");
  return Number(output[0]);
}

// M2.2: contador agregado ATUAL das substituicoes por unidade (base da publicacao). Os cenarios do 08A-08D nao criam
// substituicoes, entao a base e 0; o valor e lido do banco para nunca mascarar uma mudanca real.
export function locationIdentityBase(sql, menuId) {
  assert.match(menuId, uuid);
  const value = sql(`select location_identity_revision from public.nfc_menus where id = '${menuId}';`).trim();
  assert.match(value, /^[0-9]+$/, "menu da fixture inexistente");
  return Number(value);
}
