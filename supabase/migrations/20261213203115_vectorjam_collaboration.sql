create schema vectorjam_private;
revoke all on schema vectorjam_private from public, anon;
grant usage on schema vectorjam_private to authenticated;

create table public.vj_boards (
  id uuid primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 140),
  kind text not null check (kind in ('jam', 'design')),
  revision integer not null default 0,
  updated_at timestamptz not null default now()
);

create table public.vj_members (
  board_id uuid not null references public.vj_boards (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'editor', 'commenter', 'viewer')),
  display_name text not null check (char_length(display_name) between 1 and 60),
  primary key (board_id, user_id)
);

create table public.vj_states (
  board_id uuid primary key references public.vj_boards (id) on delete cascade,
  revision integer not null default 0,
  state text not null check (octet_length(state) between 1 and 25000000)
);

create table vectorjam_private.invites (
  token_hash bytea primary key,
  board_id uuid not null references public.vj_boards (id) on delete cascade,
  role text not null check (role in ('editor', 'commenter', 'viewer')),
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_by uuid references auth.users (id) on delete cascade
);

create table public.vj_comments (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.vj_boards (id) on delete cascade,
  author_id uuid default auth.uid() references auth.users (id) on delete set null,
  page_id text not null check (char_length(page_id) between 1 and 100),
  body text not null check (char_length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index vj_boards_owner_idx on public.vj_boards (owner_id);
create index vj_members_user_idx on public.vj_members (user_id, board_id);
create index vj_invites_board_idx on vectorjam_private.invites (board_id);
create index vj_invites_accepted_idx on vectorjam_private.invites (accepted_by);
create index vj_comments_feed_idx on public.vj_comments (board_id, page_id, created_at desc);
create index vj_comments_author_idx on public.vj_comments (author_id);

alter table public.vj_boards enable row level security;
alter table public.vj_states enable row level security;
alter table public.vj_members enable row level security;
alter table public.vj_comments enable row level security;
alter table vectorjam_private.invites enable row level security;

revoke all on public.vj_boards, public.vj_states, public.vj_members, public.vj_comments from public, anon, authenticated;
grant select on public.vj_boards, public.vj_states, public.vj_members, public.vj_comments to authenticated;
grant insert (board_id, page_id, body) on public.vj_comments to authenticated;

-- The lookup cannot be implemented with a recursive policy on vj_members.
create function vectorjam_private.board_role(p_board uuid) returns text
language sql stable security definer set search_path = ''
as $$
  select role from public.vj_members
    where board_id = p_board and user_id = (select auth.uid());
$$;

create policy "Board members read metadata" on public.vj_boards for select to authenticated
  using (vectorjam_private.board_role(id) is not null);
create policy "Board members read state" on public.vj_states for select to authenticated
  using (vectorjam_private.board_role(board_id) is not null);
create policy "Board members see participants" on public.vj_members for select to authenticated
  using (user_id = (select auth.uid()) or vectorjam_private.board_role(board_id) is not null);
create policy "Board members read comments" on public.vj_comments for select to authenticated
  using (vectorjam_private.board_role(board_id) is not null);
create policy "Commenters write as themselves" on public.vj_comments for insert to authenticated
  with check (author_id = (select auth.uid()) and vectorjam_private.board_role(board_id) in ('owner', 'editor', 'commenter'));

create function vectorjam_private.create_board(p_board uuid, p_name text, p_kind text, p_state text, p_display text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'Sign in to create an online board.' using errcode = '42501';
  end if;
  insert into public.vj_boards (id, owner_id, name, kind) values (p_board, caller, trim(p_name), p_kind);
  insert into public.vj_states (board_id, state) values (p_board, p_state);
  insert into public.vj_members (board_id, user_id, role, display_name)
    values (p_board, caller, 'owner', coalesce(nullif(left(trim(p_display), 60), ''), 'Guest'));
  return p_board;
end;
$$;

-- Serialize saves with access changes. A stale writer must merge the latest Yjs state first.
create function vectorjam_private.save_board(p_board uuid, p_revision integer, p_name text, p_state text)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  current_revision integer;
begin
  select revision into current_revision from public.vj_boards where id = p_board for update;
  if current_revision is null or coalesce(vectorjam_private.board_role(p_board), '') not in ('owner', 'editor') then
    raise exception 'You do not have edit access to this board.' using errcode = '42501';
  end if;
  if p_revision is distinct from current_revision then
    return -1;
  end if;
  current_revision := current_revision + 1;
  update public.vj_states set revision = current_revision, state = p_state where board_id = p_board;
  update public.vj_boards set revision = current_revision, name = trim(p_name), updated_at = now() where id = p_board;
  return current_revision;
end;
$$;

create function vectorjam_private.create_invite(p_board uuid, p_role text, p_token text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if vectorjam_private.board_role(p_board) is distinct from 'owner' then
    raise exception 'Only the owner can invite someone.' using errcode = '42501';
  end if;
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid invite code.' using errcode = '22023';
  end if;
  delete from vectorjam_private.invites where board_id = p_board and expires_at <= now();
  insert into vectorjam_private.invites (token_hash, board_id, role)
    values (sha256(convert_to(p_token, 'UTF8')), p_board, p_role);
end;
$$;

create function vectorjam_private.accept_invite(p_token text, p_display text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  invitation vectorjam_private.invites%rowtype;
begin
  if caller is null or p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'Sign in and open a valid invitation.' using errcode = '42501';
  end if;
  select * into invitation from vectorjam_private.invites
    where token_hash = sha256(convert_to(p_token, 'UTF8')) and expires_at > now()
    for update;
  if invitation.board_id is null
    or (invitation.accepted_by is not null and invitation.accepted_by <> caller)
    or (invitation.accepted_by = caller and vectorjam_private.board_role(invitation.board_id) is null) then
    raise exception 'This invitation expired or has already been used.' using errcode = '22023';
  end if;
  if vectorjam_private.board_role(invitation.board_id) = 'owner' then
    return invitation.board_id;
  end if;
  if invitation.accepted_by is null then
    insert into public.vj_members (board_id, user_id, role, display_name)
      values (invitation.board_id, caller, invitation.role, coalesce(nullif(left(trim(p_display), 60), ''), 'Guest'))
      on conflict (board_id, user_id) do update set role = excluded.role, display_name = excluded.display_name;
    update vectorjam_private.invites set accepted_by = caller where token_hash = invitation.token_hash;
  end if;
  return invitation.board_id;
end;
$$;

create function vectorjam_private.manage_member(p_board uuid, p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.vj_boards where id = p_board for update;
  if vectorjam_private.board_role(p_board) is distinct from 'owner' or p_user = auth.uid() then
    raise exception 'Only the owner can change team access.' using errcode = '42501';
  end if;
  if p_role is null then
    delete from public.vj_members where board_id = p_board and user_id = p_user and role <> 'owner';
  else
    if p_role not in ('editor', 'commenter', 'viewer') then
      raise exception 'Invalid collaborator role.' using errcode = '22023';
    end if;
    update public.vj_members set role = p_role where board_id = p_board and user_id = p_user and role <> 'owner';
  end if;
end;
$$;

create function vectorjam_private.revoke_invites(p_board uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if vectorjam_private.board_role(p_board) is distinct from 'owner' then
    raise exception 'Only the owner can cancel invitations.' using errcode = '42501';
  end if;
  delete from vectorjam_private.invites where board_id = p_board and accepted_by is null;
end;
$$;

-- Publish only lightweight metadata changes. Document state is read through the Data API.
alter publication supabase_realtime add table public.vj_boards, public.vj_comments;

create function vectorjam_private.room_member(p_topic text) returns boolean
language sql stable set search_path = ''
as $$
  select case
    when p_topic ~ '^vj:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then vectorjam_private.board_role(substring(p_topic from 4)::uuid) is not null
    else false
  end;
$$;

create policy "Vectorjam members receive room events" on realtime.messages for select to authenticated
  using (extension in ('broadcast', 'presence') and vectorjam_private.room_member((select realtime.topic())));
create policy "Vectorjam members send room events" on realtime.messages for insert to authenticated
  with check (extension in ('broadcast', 'presence') and vectorjam_private.room_member((select realtime.topic())));

-- Expose invoker functions only. Definer functions stay in the unexposed schema.
create function public.vj_create_board(p_board uuid, p_name text, p_kind text, p_state text, p_display text)
returns uuid language sql set search_path = ''
as $$ select vectorjam_private.create_board(p_board, p_name, p_kind, p_state, p_display); $$;

create function public.vj_save_board(p_board uuid, p_revision integer, p_name text, p_state text)
returns integer language sql set search_path = ''
as $$ select vectorjam_private.save_board(p_board, p_revision, p_name, p_state); $$;

create function public.vj_create_invite(p_board uuid, p_role text, p_token text)
returns void language sql set search_path = ''
as $$ select vectorjam_private.create_invite(p_board, p_role, p_token); $$;

create function public.vj_accept_invite(p_token text, p_display text)
returns uuid language sql set search_path = ''
as $$ select vectorjam_private.accept_invite(p_token, p_display); $$;

create function public.vj_manage_member(p_board uuid, p_user uuid, p_role text)
returns void language sql set search_path = ''
as $$ select vectorjam_private.manage_member(p_board, p_user, p_role); $$;

create function public.vj_revoke_invites(p_board uuid)
returns void language sql set search_path = ''
as $$ select vectorjam_private.revoke_invites(p_board); $$;

revoke all on all functions in schema vectorjam_private from public, anon, authenticated;
grant execute on all functions in schema vectorjam_private to authenticated;
revoke execute on function public.vj_create_board(uuid, text, text, text, text),
  public.vj_save_board(uuid, integer, text, text), public.vj_create_invite(uuid, text, text),
  public.vj_accept_invite(text, text), public.vj_manage_member(uuid, uuid, text),
  public.vj_revoke_invites(uuid) from public, anon, authenticated;
grant execute on function public.vj_create_board(uuid, text, text, text, text),
  public.vj_save_board(uuid, integer, text, text), public.vj_create_invite(uuid, text, text),
  public.vj_accept_invite(text, text), public.vj_manage_member(uuid, uuid, text),
  public.vj_revoke_invites(uuid) to authenticated;
