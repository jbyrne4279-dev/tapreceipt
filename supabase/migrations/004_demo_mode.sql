-- Opens the demo till for one shop. Off by default and deliberately not
-- settable from the dashboard: a page that fabricates sales should never be one
-- mis-click away for a real retailer, so turning it on takes database access.
alter table shops add column if not exists demo_mode boolean not null default false;
