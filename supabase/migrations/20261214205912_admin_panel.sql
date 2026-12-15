-- Provision the single verified account separately, from a trusted database
-- connection. Never distribute its email, password or a privileged API key.
create table vectorjam_private.panel_admin (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  email text not null check (email <> '' and email = lower(email))
);
alter table vectorjam_private.panel_admin enable row level security;
revoke all on vectorjam_private.panel_admin from public, anon, authenticated;

-- Look up both the current identity and its live session. A recycled email,
-- editable profile metadata or an access token from a signed-out session
-- must never grant admin access.
create function vectorjam_private.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from vectorjam_private.panel_admin a
    join auth.users u on u.id = a.user_id and lower(u.email) = a.email
    join auth.sessions s on s.user_id = u.id and s.id = (auth.jwt()->>'session_id')::uuid
    where a.user_id = auth.uid()
      and u.email_confirmed_at is not null and u.is_anonymous is false
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
      and (s.not_after is null or s.not_after > now())
      and (auth.jwt()->'amr') @> '[{"method":"password"}]'::jsonb
  );
$$;

create function vectorjam_private.admin_overview(p_search text, p_page integer) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  term text := lower(left(trim(coalesce(p_search, '')), 120));
  page_size constant integer := 20;
begin
  if not vectorjam_private.is_admin() then
    raise insufficient_privilege using message = 'Admin access required';
  end if;

  return (
    with accounts as (
      select u.id, u.email, left(u.raw_user_meta_data->>'display_name', 60) as name,
        u.created_at, u.last_sign_in_at, u.email_confirmed_at is not null as verified
      from auth.users u
      where u.deleted_at is null and u.is_anonymous is false
    ), matches as (
      select * from accounts where term = ''
        or strpos(lower(email), term) > 0 or strpos(lower(name), term) > 0
    ), page as (
      select * from matches order by created_at desc, id
      limit page_size offset greatest(p_page, 0)::bigint * page_size
    )
    select jsonb_build_object(
      'users', (select count(*) from accounts),
      'jam', (select count(*) from public.vj_boards where kind = 'jam'),
      'design', (select count(*) from public.vj_boards where kind = 'design'),
      'comments', (select count(*) from public.vj_comments),
      'matched', (select count(*) from matches),
      'pageSize', page_size,
      'accounts', coalesce((
        select jsonb_agg(jsonb_build_object(
          'name', p.name, 'email', p.email, 'verified', p.verified,
          'joined', p.created_at, 'lastLogin', p.last_sign_in_at,
          'admin', p.id = auth.uid(),
          'files', (select count(*) from public.vj_boards where owner_id = p.id)
        ) order by p.created_at desc, p.id) from page p
      ), '[]'::jsonb)
    )
  );
end;
$$;

create function public.vj_is_admin() returns boolean
language sql stable security invoker set search_path = ''
as $$ select vectorjam_private.is_admin(); $$;
create function public.vj_admin_overview(p_search text, p_page integer) returns jsonb
language sql stable security invoker set search_path = ''
as $$ select vectorjam_private.admin_overview(p_search, p_page); $$;

revoke execute on function vectorjam_private.is_admin(), vectorjam_private.admin_overview(text, integer),
  public.vj_is_admin(), public.vj_admin_overview(text, integer) from public, anon, authenticated;
grant execute on function vectorjam_private.is_admin(), vectorjam_private.admin_overview(text, integer),
  public.vj_is_admin(), public.vj_admin_overview(text, integer) to authenticated;
