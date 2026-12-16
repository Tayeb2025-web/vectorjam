create role anon;
create role authenticated;
create schema auth;
create table auth.users (
  id uuid primary key, email text unique, email_confirmed_at timestamptz,
  is_anonymous boolean default false, deleted_at timestamptz, banned_until timestamptz,
  raw_user_meta_data jsonb, created_at timestamptz default now(), last_sign_in_at timestamptz
);
create table auth.sessions (id uuid primary key, user_id uuid, not_after timestamptz);
create function auth.jwt() returns jsonb language sql stable
as $$ select current_setting('request.jwt.claims', true)::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
grant usage on schema auth to authenticated;
create publication supabase_realtime;
create schema realtime;
create table realtime.messages (extension text);
create function realtime.topic() returns text language sql as $$ select ''::text $$;
\ir ../supabase/migrations/20261213203115_vectorjam_collaboration.sql
\ir ../supabase/migrations/20261213222737_account_workspace.sql
\ir ../supabase/migrations/20261214205912_admin_panel.sql

insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-4000-8000-000000000001','owner@example.test',now(),'{"display_name":"Owner"}'),
  ('00000000-0000-4000-8000-000000000002','other@example.test',now(),'{"admin":true,"display_name":"Owner"}');
insert into auth.users(id, email) select gen_random_uuid(), i || '@example.test' from generate_series(1,20) i;
insert into auth.users(id, is_anonymous) values (gen_random_uuid(), true);
insert into auth.sessions(id, user_id) values
  ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000002');
