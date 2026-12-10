-- A till assistant needs to check a receipt during a return. Until now the
-- only way in was a token that could also rewrite the branding, revoke the
-- owner's own access and erase the shop.
--
-- Existing tokens become owners, so nobody loses access to anything they had.
alter table shop_tokens add column if not exists role text not null default 'owner';

alter table shop_tokens drop constraint if exists shop_tokens_role_check;
alter table shop_tokens add constraint shop_tokens_role_check
  check (role in ('owner', 'staff'));
