-- Opaque, per-client capabilities. No agent gets a Supabase session or service key.
create schema vj_mcp;
revoke all on schema vj_mcp from public;
grant usage on schema vj_mcp to authenticated, anon;

create table vj_mcp.connections (
  id uuid primary key default gen_random_uuid(),
  account uuid not null references auth.users(id) on delete cascade,
  label text not null,
  client_id text,
  redirect_uri text,
  boards jsonb not null,
  can_create boolean not null,
  challenge text,
  code_hash bytea unique,
  access_hash bytea unique,
  refresh_hash bytea unique,
  issued timestamptz not null default now(),
  expires timestamptz not null,
  access_until timestamptz
);
create index mcp_account_idx on vj_mcp.connections(account);
alter table vj_mcp.connections enable row level security;
revoke all on vj_mcp.connections from public, anon, authenticated;

create function vj_mcp.visible(p_account uuid, p_id uuid) returns boolean
language sql stable set search_path = '' as $$
  with recursive ancestors as (
    select id, entry from public.vj_library_entries where user_id = p_account and id = p_id
    union
    select e.id, e.entry from ancestors a join public.vj_library_entries e
      on e.user_id = p_account and e.id::text = a.entry->>'parent'
  ) select not exists(select from ancestors where entry->>'trashed' is not null)
$$;

-- Management can only be invoked by the signed-in account, never by a capability.
create function vj_mcp.manage(p_action text, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  rights jsonb := p_data->'boards';
  allow_create boolean := coalesce((p_data->>'can_create')::boolean,false);
  secret text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  label_text text := trim(p_data->>'label');
begin
  if not exists (select from auth.users where id = caller and not is_anonymous
    and email_confirmed_at is not null and deleted_at is null and (banned_until is null or banned_until <= now()))
    then raise exception 'Sign in with a verified account.' using errcode='42501'; end if;
  delete from vj_mcp.connections where account = caller and expires <= now();
  if p_action = 'list' then
    return coalesce((select jsonb_agg(jsonb_build_object('id',id,'label',label,'boards',boards,
      'can_create',can_create,'expires',expires,'issued',issued) order by issued desc)
      from vj_mcp.connections where account = caller and access_hash is not null),'[]'::jsonb);
  elsif p_action = 'revoke' then
    delete from vj_mcp.connections where account = caller and id = (p_data->>'id')::uuid;
    return '{}'::jsonb;
  end if;
  if jsonb_typeof(rights) is distinct from 'object' or (rights = '{}'::jsonb and not allow_create)
    or coalesce(length(label_text),0) not between 1 and 140 then raise exception 'Choose files or allow creation.'; end if;
  if exists (select from jsonb_each_text(rights) r
    left join public.vj_members m on m.board_id::text = r.key and m.user_id = caller
    where m.role is null or r.value is null or r.value not in ('read','edit')
      or (r.value='edit' and m.role not in ('owner','editor')) or not vj_mcp.visible(caller,m.board_id))
    then raise exception 'Access changed. Check the selected files.' using errcode='42501'; end if;
  if p_action = 'authorize' and p_data->>'challenge' ~ '^[a-zA-Z0-9_-]{43}$'
    and length(p_data->>'client_id') between 1 and 4096 and length(p_data->>'redirect_uri') between 1 and 1024 then
    insert into vj_mcp.connections(account,label,boards,can_create,client_id,redirect_uri,challenge,code_hash,expires)
      values(caller,label_text,rights,allow_create,p_data->>'client_id',p_data->>'redirect_uri',p_data->>'challenge',
        sha256(convert_to(secret,'UTF8')),now()+interval '2 minutes');
    return jsonb_build_object('code',secret);
  elsif p_action = 'token' then
    secret := 'vj_' || secret;
    insert into vj_mcp.connections(account,label,boards,can_create,access_hash,access_until,expires)
      values(caller,label_text,rights,allow_create,sha256(convert_to(secret,'UTF8')),now()+interval '30 days',now()+interval '30 days');
    return jsonb_build_object('token',secret);
  end if;
  raise exception 'Invalid connection request.';
end $$;

-- Code exchange and rotating refresh tokens are serialized by the UPDATE.
create function vj_mcp.exchange(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  access_key text := 'vj_' || replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','');
  refresh_key text := 'vjr_' || replace(gen_random_uuid()::text || gen_random_uuid()::text,'-','');
  verifier text := p_data->>'code_verifier';
begin
  update vj_mcp.connections c set
    access_hash = sha256(convert_to(access_key,'UTF8')), refresh_hash = sha256(convert_to(refresh_key,'UTF8')),
    code_hash = null, challenge = null, access_until = now()+interval '1 hour', expires = now()+interval '30 days'
  where c.client_id = p_data->>'client_id' and c.expires > now()
    and exists (select from auth.users where id=c.account and deleted_at is null and not is_anonymous
      and email_confirmed_at is not null and (banned_until is null or banned_until <= now()))
    and ((p_data->>'grant_type'='authorization_code'
      and c.code_hash=sha256(convert_to(p_data->>'code','UTF8'))
      and c.redirect_uri=p_data->>'redirect_uri' and verifier ~ '^[A-Za-z0-9._~-]{43,128}$'
      and c.challenge=rtrim(translate(encode(sha256(convert_to(verifier,'UTF8')),'base64'),'+/','-_'),'='))
    or (p_data->>'grant_type'='refresh_token' and c.refresh_hash=sha256(convert_to(p_data->>'refresh_token','UTF8'))));
  if not found then return jsonb_build_object('error','invalid_grant'); end if;
  return jsonb_build_object('access_token',access_key,'refresh_token',refresh_key,'expires_in',3600,
    'token_type','Bearer','scope','boards');
end $$;

create function vj_mcp.request(p_token text,p_op text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  connection vj_mcp.connections%rowtype;
  board uuid;
  current_revision int;
  can_write boolean;
begin
  select c.* into connection from vj_mcp.connections c join auth.users u on u.id=c.account
  where c.access_hash=sha256(convert_to(p_token,'UTF8')) and c.access_until > now() and c.expires > now()
    and not u.is_anonymous and u.deleted_at is null and u.email_confirmed_at is not null
    and (u.banned_until is null or u.banned_until<=now()) for update of c;
  if not found then return '{"error":"unauthorized"}'::jsonb; end if;
  if p_op='check' then return jsonb_build_object('canCreate',connection.can_create); end if;
  if p_op='list' then
    return jsonb_build_object('canCreate',connection.can_create,'boards', coalesce((
      select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name,'kind',b.kind,'revision',b.revision,
        'updated',b.updated_at,'editable',r.value='edit' and m.role in ('owner','editor')) order by b.updated_at desc)
      from jsonb_each_text(connection.boards) r join public.vj_members m
        on m.user_id=connection.account and m.board_id=r.key::uuid
        join public.vj_boards b on b.id=m.board_id where vj_mcp.visible(connection.account,b.id)), '[]'::jsonb));
  elsif p_op='create' and connection.can_create then
    board := gen_random_uuid();
    insert into public.vj_boards(id,owner_id,name,kind,outline)
      values(board,connection.account,trim(p_data->>'name'),p_data->>'kind',array(select jsonb_array_elements_text(p_data->'outline')));
    insert into public.vj_members(board_id,user_id,role,display_name)
      select board,id,'owner',left(coalesce(nullif(trim(raw_user_meta_data->>'display_name'),''),'Member'),60)
        from auth.users where id=connection.account;
    insert into public.vj_states(board_id,state) values(board,p_data->>'state');
    update vj_mcp.connections set boards=boards || jsonb_build_object(board::text,'edit') where id=connection.id;
    return jsonb_build_object('id',board,'revision',0);
  end if;
  board := (p_data->>'id')::uuid;
  if not coalesce(connection.boards ? board::text,false) or not vj_mcp.visible(connection.account,board)
    then return '{"error":"forbidden"}'::jsonb; end if;
  if p_op='read' then
    return coalesce((select jsonb_build_object('id',b.id,'name',b.name,'kind',b.kind,'revision',b.revision,
      'updated',b.updated_at,'state',s.state,'editable',connection.boards->>board::text='edit' and m.role in ('owner','editor'))
      from public.vj_boards b join public.vj_states s on s.board_id=b.id
      join public.vj_members m on m.board_id=b.id and m.user_id=connection.account where b.id=board),
      '{"error":"forbidden"}'::jsonb);
  elsif p_op='save' and connection.boards->>board::text='edit' then
    select revision into current_revision from public.vj_boards where id=board for update;
    select role in ('owner','editor') into can_write from public.vj_members
      where board_id=board and user_id=connection.account for share;
    if can_write is true then
      if current_revision is distinct from (p_data->>'revision')::int then return '{"error":"conflict"}'::jsonb; end if;
      insert into public.vj_versions(id,board_id,name,state)
        select gen_random_uuid(),board,'Before AI edit',state from public.vj_states where board_id=board;
      update public.vj_states set state=p_data->>'state',revision=current_revision+1 where board_id=board;
      update public.vj_boards set revision=current_revision+1,updated_at=now(),
        outline=array(select jsonb_array_elements_text(p_data->'outline')) where id=board;
      return jsonb_build_object('id',board,'revision',current_revision+1);
    end if;
  end if;
  return '{"error":"forbidden"}'::jsonb;
end $$;

create function public.vj_mcp_manage(p_action text,p_data jsonb) returns jsonb
language sql security invoker set search_path = '' as $$ select vj_mcp.manage(p_action,p_data) $$;
create function public.vj_mcp_exchange(p_data jsonb) returns jsonb
language sql security invoker set search_path = '' as $$ select vj_mcp.exchange(p_data) $$;
create function public.vj_mcp_request(p_token text,p_op text,p_data jsonb) returns jsonb
language sql security invoker set search_path = '' as $$ select vj_mcp.request(p_token,p_op,p_data) $$;

revoke execute on all functions in schema vj_mcp from public,anon,authenticated;
revoke execute on function public.vj_mcp_manage(text,jsonb),public.vj_mcp_exchange(jsonb),
  public.vj_mcp_request(text,text,jsonb) from public,anon,authenticated;
grant execute on function vj_mcp.manage(text,jsonb),public.vj_mcp_manage(text,jsonb) to authenticated;
grant execute on function vj_mcp.exchange(jsonb),vj_mcp.request(text,text,jsonb),
  public.vj_mcp_exchange(jsonb),public.vj_mcp_request(text,text,jsonb) to anon;
notify pgrst, 'reload schema';
