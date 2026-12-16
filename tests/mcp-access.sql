-- Run with psql -X -f tests/mcp-access.sql in a disposable, empty PostgreSQL database.
\set ON_ERROR_STOP on
begin;
\ir cloud-fixture.sql
\ir ../supabase/migrations/20261216192747_mcp_access.sql

set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-000000000001","is_anonymous":false}';
do $$
declare
  owner_id uuid := auth.uid();
  stranger uuid := '00000000-0000-4000-8000-000000000002';
  form jsonb := '{"label":"test","can_create":true,"boards":{},"client_id":"client","redirect_uri":"http://localhost:9999/cb"}';
  verifier text := repeat('v',50);
  payload jsonb;
  result jsonb;
  token text;
  reader text;
  board uuid;
  other_id uuid := gen_random_uuid();
  parent uuid := gen_random_uuid();
begin
  assert not has_function_privilege('anon','public.vj_mcp_manage(text,jsonb)','execute');
  assert not has_table_privilege('anon','vj_mcp.connections','select');
  assert not has_table_privilege('authenticated','vj_mcp.connections','select');
  insert into public.vj_boards(id,owner_id,name,kind) values(other_id,stranger,'Secret','jam');
  insert into public.vj_members values(other_id,stranger,'owner','Other');
  set local role authenticated;
  begin
    perform public.vj_mcp_manage('token',form || jsonb_build_object('boards',jsonb_build_object(other_id,'read')));
    raise exception 'Unowned board was granted';
  exception when insufficient_privilege then null; end;
  result := public.vj_mcp_manage('authorize', form || jsonb_build_object('challenge',
    rtrim(translate(encode(sha256(convert_to(verifier,'UTF8')),'base64'),'+/','-_'),'=')));
  payload := form || result || jsonb_build_object('grant_type','authorization_code','code_verifier',verifier);
  set local role anon;
  assert public.vj_mcp_exchange(payload || '{"code_verifier":"wrong"}') ? 'error';
  assert public.vj_mcp_exchange(payload || '{"redirect_uri":"http://localhost:9999/other"}') ? 'error';
  result := public.vj_mcp_exchange(payload);
  token := result->>'access_token';
  assert token is not null and public.vj_mcp_exchange(payload) ? 'error';
  payload := result || '{"client_id":"client","grant_type":"refresh_token"}';
  result := public.vj_mcp_exchange(payload);
  assert public.vj_mcp_exchange(payload) ? 'error';
  assert public.vj_mcp_request(token,'check','{}') ? 'error';
  token := result->>'access_token';
  assert public.vj_mcp_request(token,'check','{}')->>'canCreate'='true';
  board := (public.vj_mcp_request(token,'create','{"name":"One","state":"bytes","kind":"jam","outline":["Page"]}')->>'id')::uuid;
  assert public.vj_mcp_request(token,'read',jsonb_build_object('id',other_id)) ? 'error';
  payload := jsonb_build_object('id',board,'revision',0,'state','new','outline',jsonb_build_array('Page'));
  assert public.vj_mcp_request(token,'save',payload)->>'revision'='1';
  assert public.vj_mcp_request(token,'save',payload)->>'error'='conflict';
  set local role authenticated;
  reader := public.vj_mcp_manage('token',jsonb_build_object('label','reader','boards',jsonb_build_object(board,'read')))->>'token';
  set local role anon;
  assert public.vj_mcp_request(reader,'save',payload)->>'error'='forbidden';
  assert public.vj_mcp_request(reader,'create','{}')->>'error'='forbidden';
  assert public.vj_mcp_request(reader,'read',payload)->>'state'='new';
  reset role;
  assert (select state='bytes' from public.vj_versions where board_id=board);
  update public.vj_members set role='viewer' where board_id=board;
  assert public.vj_mcp_request(token,'save',payload)->>'error'='forbidden';
  insert into public.vj_library_entries(user_id,id,entry) values
    (owner_id,board,jsonb_build_object('type','file','id',board,'parent',parent)),
    (owner_id,parent,jsonb_build_object('type','folder','id',parent,'trashed',1));
  assert public.vj_mcp_request(token,'read',payload) ? 'error';
  assert public.vj_mcp_request(token,'list','{}')->'boards'='[]'::jsonb;
  delete from public.vj_library_entries;
  delete from public.vj_members where board_id=board;
  assert public.vj_mcp_request(reader,'read',payload) ? 'error';
  set local role authenticated;
  result := public.vj_mcp_manage('list','{}');
  assert jsonb_array_length(result)=2 and result::text not like '%' || reader || '%';
  perform public.vj_mcp_manage('revoke',item) from jsonb_array_elements(result) item;
  set local role anon;
  assert public.vj_mcp_request(token,'check','{}')->>'error'='unauthorized';
  assert public.vj_mcp_request(reader,'check','{}')->>'error'='unauthorized';
end $$;
rollback;
