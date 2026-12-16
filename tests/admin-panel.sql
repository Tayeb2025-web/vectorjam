-- Run with psql -X -f tests/admin-panel.sql in a disposable, empty PostgreSQL database.
\set ON_ERROR_STOP on
begin;
\ir cloud-fixture.sql
insert into public.vj_boards(id,owner_id,name,kind) values
  (gen_random_uuid(),'00000000-0000-4000-8000-000000000002','Private title','design');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000000001","session_id":"00000000-0000-4000-8000-000000000011","amr":[{"method":"password"}]}';
do $$
begin
  assert not public.vj_is_admin();
  assert not has_function_privilege('anon','public.vj_admin_overview(text,integer)','execute');
  assert not has_function_privilege('anon','public.vj_is_admin()','execute');
  assert not has_table_privilege('authenticated','vectorjam_private.panel_admin','select');
  assert not has_table_privilege('authenticated','vectorjam_private.panel_admin','insert');
end $$;
reset role;
insert into vectorjam_private.panel_admin(user_id, email)
select id, email from auth.users where email = 'owner@example.test';
do $$
begin
  insert into vectorjam_private.panel_admin(user_id,email) select id,email from auth.users where email='other@example.test';
  raise exception 'A second admin was allowed';
exception when unique_violation then null;
end $$;
set local role authenticated;
do $$
declare report jsonb := public.vj_admin_overview('',0);
begin
  assert public.vj_is_admin();
  assert report->>'users' = '22' and report->>'design' = '1';
  assert jsonb_array_length(report->'accounts') = 20;
  assert jsonb_array_length(public.vj_admin_overview('',1)->'accounts') = 2;
  assert public.vj_admin_overview(' OTHER@',0)->'accounts'->0->>'files' = '1';
  assert public.vj_admin_overview('%',0)->>'matched' = '0';
  assert report::text not like '%Private title%';
  assert not exists(select from public.vj_boards);
end $$;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000000002","session_id":"00000000-0000-4000-8000-000000000012","amr":[{"method":"password"}],"user_metadata":{"admin":true}}';
do $$
begin
  assert not public.vj_is_admin();
  perform public.vj_admin_overview('',0);
  raise exception 'A non-admin could read the directory';
exception when insufficient_privilege then null;
end $$;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000000001","session_id":"00000000-0000-4000-8000-000000000011","amr":[{"method":"recovery"}]}';
do $$ begin assert not public.vj_is_admin(); end $$;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000000001","session_id":"00000000-0000-4000-8000-000000000011","amr":[{"method":"password"}]}';
reset role;
update auth.users set email_confirmed_at = null where email = 'owner@example.test';
do $$ begin assert not public.vj_is_admin(); end $$;
update auth.users set email_confirmed_at = now(), email = 'changed@example.test' where email = 'owner@example.test';
do $$ begin assert not public.vj_is_admin(); end $$;
update auth.users set email = 'owner@example.test' where email = 'changed@example.test';
update auth.sessions set not_after = now() - interval '1 minute';
do $$ begin assert not public.vj_is_admin(); end $$;
delete from auth.sessions;
do $$ begin assert not public.vj_is_admin(); end $$;
rollback;
