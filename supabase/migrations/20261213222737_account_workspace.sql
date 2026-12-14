alter table public.vj_boards add column outline text[] not null default '{}'
  check (cardinality(outline) <= 1000 and octet_length(outline::text) <= 600000);

create table public.vj_library_entries (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null,
  entry jsonb not null check (
    jsonb_typeof(entry) = 'object' and octet_length(entry::text) <= 4000
    and entry ? 'id' and (entry->>'id')::uuid = id
    and entry ? 'type' and entry->>'type' in ('file', 'folder')
  ),
  board_id uuid generated always as (case when entry->>'type' = 'file' then id end) stored,
  primary key (user_id, id),
  foreign key (board_id, user_id) references public.vj_members (board_id, user_id) on delete cascade
);
create index vj_library_entries_membership_idx on public.vj_library_entries (board_id, user_id) where board_id is not null;

create table public.vj_versions (
  id uuid primary key,
  board_id uuid not null references public.vj_boards (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 140),
  saved_at timestamptz not null default now(),
  state text not null check (octet_length(state) between 1 and 25000000)
);
create index vj_versions_board_date_idx on public.vj_versions (board_id, saved_at desc);

create table public.vj_preferences (
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  key text not null check (key in ('theme', 'workspace', 'view', 'order', 'direction', 'viewedDirection', 'paper')),
  value text not null check (char_length(value) between 1 and 140),
  primary key (user_id, key)
);

alter table public.vj_library_entries enable row level security;
alter table public.vj_versions enable row level security;
alter table public.vj_preferences enable row level security;

revoke all on public.vj_library_entries, public.vj_versions, public.vj_preferences from public, anon, authenticated;
grant select on public.vj_library_entries, public.vj_versions, public.vj_preferences to authenticated;
grant insert, update on public.vj_preferences to authenticated;

create policy "Read your library" on public.vj_library_entries for select to authenticated
  using (user_id = (select auth.uid()));
create policy "Read versions of boards you can access" on public.vj_versions for select to authenticated
  using (vectorjam_private.board_role(board_id) is not null);
create policy "Read your preferences" on public.vj_preferences for select to authenticated
  using (user_id = (select auth.uid()));
create policy "Insert your preferences" on public.vj_preferences for insert to authenticated
  with check (user_id = (select auth.uid()) and not coalesce((select auth.jwt()->>'is_anonymous')::boolean, true));
create policy "Update your preferences" on public.vj_preferences for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and not coalesce((select auth.jwt()->>'is_anonymous')::boolean, true));

-- Reuse the collaboration save and revision check. Take the history snapshot under the same lock.
create function vectorjam_private.save_workspace_board(
  p_board uuid, p_revision integer, p_name text, p_state text, p_outline text[], p_checkpoint uuid
) returns integer language plpgsql security definer set search_path = ''
as $$
declare
  next_revision integer;
begin
  if coalesce(vectorjam_private.board_role(p_board), '') not in ('owner', 'editor') then
    raise exception 'You do not have edit access to this board.' using errcode = '42501';
  end if;
  perform 1 from public.vj_boards where id = p_board for update;
  if p_checkpoint is not null then
    insert into public.vj_versions (id, board_id, name, state)
      select p_checkpoint, board_id, 'Before editing', state from public.vj_states
      where board_id = p_board and revision = p_revision
      on conflict (id) do nothing;
  end if;
  next_revision := vectorjam_private.save_board(p_board, p_revision, p_name, p_state);
  if next_revision <> -1 then
    update public.vj_boards set outline = p_outline where id = p_board;
  end if;
  return next_revision;
end;
$$;

-- Keep creation, moves, imports, and permanent deletion atomic across the library and live boards.
create function vectorjam_private.write_library(
  p_entries jsonb, p_boards jsonb, p_versions jsonb, p_purge uuid[], p_if_missing boolean, p_display text
) returns void language plpgsql security definer set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  item jsonb;
  entry_update jsonb;
  item_id uuid;
  owner uuid;
  expected_revision integer;
  item_outline text[];
begin
  if caller is null or coalesce((auth.jwt()->>'is_anonymous')::boolean, true) then
    raise exception 'Sign in to an account to save files.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(caller::text, 7320));

  for item in select value from jsonb_array_elements(p_boards) order by value->>'id' loop
    item_id := (item->>'id')::uuid;
    expected_revision := (item->>'revision')::integer;
    select coalesce(array_agg(page_name), '{}') into item_outline
      from jsonb_array_elements_text(item->'outline') as pages(page_name);
    if expected_revision is null then
      if p_if_missing and exists (select 1 from public.vj_boards where id = item_id and owner_id = caller) then
        continue;
      end if;
      perform vectorjam_private.create_board(item_id, item->>'name', item->>'kind', item->>'state', p_display);
      update public.vj_boards set outline = item_outline where id = item_id;
    else
      if vectorjam_private.save_workspace_board(
        item_id, expected_revision, item->>'name', item->>'state', item_outline, (item->>'checkpoint')::uuid
      ) = -1 then
        raise exception 'This board changed on another device. Try again.' using errcode = '40001';
      end if;
    end if;
  end loop;

  for entry_update in select value from jsonb_array_elements(p_entries) loop
    item := entry_update->'entry';
    item_id := (item->>'id')::uuid;
    if item->>'type' = 'file' and vectorjam_private.board_role(item_id) is null then
      raise exception 'You do not have access to this file.' using errcode = '42501';
    end if;
    insert into public.vj_library_entries (user_id, id, entry) values (caller, item_id, item)
      on conflict (user_id, id) do update set entry = jsonb_strip_nulls(
        vj_library_entries.entry || coalesce(entry_update->'patch', excluded.entry)
      ) || jsonb_build_object('type', excluded.entry->>'type')
      where not p_if_missing and vj_library_entries.entry->>'type' = excluded.entry->>'type';
  end loop;

  if exists (
    select 1 from public.vj_library_entries e
      left join public.vj_library_entries parent on parent.user_id = e.user_id
        and parent.id = (e.entry->>'parent')::uuid and parent.entry->>'type' = 'folder'
    where e.user_id = caller and e.entry->>'parent' is not null and parent.id is null
  ) then
    raise exception 'The destination folder is unavailable.' using errcode = '23503';
  end if;
  if exists (
    with recursive ancestors(start_id, parent_id) as (
      select id, (entry->>'parent')::uuid from public.vj_library_entries
        where user_id = caller and entry->>'type' = 'folder' and entry->>'parent' is not null
      union
      select a.start_id, (e.entry->>'parent')::uuid from ancestors a
        join public.vj_library_entries e on e.user_id = caller and e.id = a.parent_id
        where e.entry->>'parent' is not null
    ) select 1 from ancestors where start_id = parent_id
  ) then
    raise exception 'A folder cannot contain itself.' using errcode = '23514';
  end if;

  for item in select value from jsonb_array_elements(p_versions) loop
    item_id := (item->>'board')::uuid;
    if coalesce(vectorjam_private.board_role(item_id), '') not in ('owner', 'editor') then
      raise exception 'You do not have edit access to this board.' using errcode = '42501';
    end if;
    insert into public.vj_versions (id, board_id, name, saved_at, state)
      values ((item->>'id')::uuid, item_id, item->>'name', (item->>'date')::timestamptz, item->>'state')
      on conflict (id) do nothing;
  end loop;

  if cardinality(p_purge) > 0 then
    if exists (
      with recursive trashed(id) as (
        select id from public.vj_library_entries where user_id = caller and entry->>'trashed' is not null
        union
        select e.id from public.vj_library_entries e join trashed t on (e.entry->>'parent')::uuid = t.id
          where e.user_id = caller
      )
      select 1 from public.vj_library_entries e where e.user_id = caller and (
        (e.id = any(p_purge) and e.id not in (select id from trashed))
        or ((e.entry->>'parent')::uuid = any(p_purge) and not (e.id = any(p_purge)))
      )
    ) then
      raise exception 'Refresh Trash before permanently deleting these items.' using errcode = '23514';
    end if;
    for item_id in select id from public.vj_library_entries
      where user_id = caller and id = any(p_purge) and entry->>'type' = 'file' order by id
    loop
      select owner_id into owner from public.vj_boards where id = item_id for update;
      if owner = caller then
        delete from public.vj_boards where id = item_id and owner_id = caller;
      else
        delete from public.vj_members where board_id = item_id and user_id = caller and role <> 'owner';
      end if;
    end loop;
    delete from public.vj_library_entries where user_id = caller and id = any(p_purge);
  end if;
end;
$$;

create function public.vj_save_board(
  p_board uuid, p_revision integer, p_name text, p_state text, p_outline text[], p_checkpoint uuid
) returns integer language sql set search_path = ''
as $$ select vectorjam_private.save_workspace_board(p_board, p_revision, p_name, p_state, p_outline, p_checkpoint); $$;

create function public.vj_write_library(
  p_entries jsonb, p_boards jsonb, p_versions jsonb, p_purge uuid[], p_if_missing boolean, p_display text
) returns void language sql set search_path = ''
as $$ select vectorjam_private.write_library(p_entries, p_boards, p_versions, p_purge, p_if_missing, p_display); $$;

revoke execute on function vectorjam_private.save_workspace_board(uuid, integer, text, text, text[], uuid),
  vectorjam_private.write_library(jsonb, jsonb, jsonb, uuid[], boolean, text),
  public.vj_save_board(uuid, integer, text, text, text[], uuid),
  public.vj_write_library(jsonb, jsonb, jsonb, uuid[], boolean, text) from public, anon, authenticated;
grant execute on function vectorjam_private.save_workspace_board(uuid, integer, text, text, text[], uuid),
  vectorjam_private.write_library(jsonb, jsonb, jsonb, uuid[], boolean, text),
  public.vj_save_board(uuid, integer, text, text, text[], uuid),
  public.vj_write_library(jsonb, jsonb, jsonb, uuid[], boolean, text) to authenticated;
