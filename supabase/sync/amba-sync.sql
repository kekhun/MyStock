begin;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists mystock_private;
revoke all on schema mystock_private from public, anon, authenticated;
create table if not exists mystock_private.amba_sync_clients (
  token_hash bytea primary key,
  user_id uuid unique not null references auth.users(id) on delete cascade,
  last_revision bigint not null default 0,
  last_changes jsonb,
  expires_at timestamptz not null,
  check (octet_length(token_hash) = 32)
);
revoke all on mystock_private.amba_sync_clients from public, anon, authenticated;

-- Give every holdings write a strictly newer server-side version.
create or replace function mystock_private.version_holdings() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 microsecond');
  return new;
end; $$;
drop trigger if exists mystock_version_holdings on public.mystock_documents;
create trigger mystock_version_holdings before update on public.mystock_documents
  for each row when (old.name = 'holdings' and new.name = 'holdings')
  execute function mystock_private.version_holdings();

create or replace function public.mystock_apply_amba(
  p_token text, p_revision bigint, p_changes jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  client mystock_private.amba_sync_clients%rowtype;
  holdings jsonb;
  change jsonb;
  entry jsonb;
  entry_index integer;
  matched integer;
  seen text[] := '{}';
  broker text;
  old_shares numeric;
  new_shares numeric;
  current_shares numeric;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '42501', message = 'sync not authorized';
  end if;
  select * into client from mystock_private.amba_sync_clients
    where token_hash = extensions.digest(p_token, 'sha256')
      and expires_at > statement_timestamp() for update;
  if not found then
    raise exception using errcode = '42501', message = 'sync not authorized';
  end if;
  if p_revision is null or p_revision < 1 or jsonb_typeof(p_changes) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'invalid sync request';
  end if;
  if jsonb_array_length(p_changes) not between 1 and 3 then
    raise exception using errcode = '22023', message = 'invalid sync request';
  end if;
  if p_revision = client.last_revision and p_changes = client.last_changes then
    return jsonb_build_object('status','already_applied','revision',p_revision);
  end if;
  if p_revision <> client.last_revision + 1 then
    raise exception using errcode = '40001', message = 'sync revision conflict';
  end if;

  select value into holdings from public.mystock_documents
    where user_id = client.user_id and name = 'holdings' for update;
  if not found or jsonb_typeof(holdings) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'holdings unavailable';
  end if;

  for change in select value from jsonb_array_elements(p_changes) loop
    broker := change->>'broker';
    if jsonb_typeof(change) is distinct from 'object' or broker is null
        or broker not in ('E*TRADE', 'E*TRADE Stock Plan (RS)', 'E*TRADE Stock Plan (ESPP)')
        or broker = any(seen)
        or jsonb_typeof(change->'before') is distinct from 'number'
        or jsonb_typeof(change->'after') is distinct from 'number' then
      raise exception using errcode = '22023', message = 'invalid position change';
    end if;
    seen := array_append(seen, broker);
    old_shares := (change->>'before')::numeric;
    new_shares := (change->>'after')::numeric;
    if old_shares < 0 or new_shares < 0 or old_shares > 100000000 or new_shares > 100000000
        or scale(old_shares) > 8 or scale(new_shares) > 8 then
      raise exception using errcode = '22023', message = 'invalid quantity';
    end if;
    matched := 0;
    for entry in select value from jsonb_array_elements(holdings) e
      where e.value->>'broker' = broker and e.value->>'symbol' = 'AMBA'
        and coalesce(e.value->'archived','false'::jsonb) = 'false'::jsonb loop
      matched := matched + 1;
    end loop;
    if matched <> 1 then
      raise exception using errcode = '40001', message = 'missing or ambiguous AMBA account';
    end if;
    select (e.n - 1)::integer, e.value into entry_index, entry
      from jsonb_array_elements(holdings) with ordinality e(value,n)
      where e.value->>'broker' = broker and e.value->>'symbol' = 'AMBA'
        and coalesce(e.value->'archived','false'::jsonb) = 'false'::jsonb;
    if jsonb_typeof(entry->'shares') is distinct from 'number' then
      raise exception using errcode = '40001', message = 'unexpected current holding';
    end if;
    current_shares := (entry->>'shares')::numeric;
    if current_shares <> old_shares then
      raise exception using errcode = '40001', message = 'holding changed; reconcile before retry';
    end if;
    holdings := jsonb_set(holdings, array[entry_index::text,'shares'], to_jsonb(new_shares), false);
  end loop;

  update public.mystock_documents set value = holdings, updated_at = clock_timestamp()
    where user_id = client.user_id and name = 'holdings';
  update mystock_private.amba_sync_clients set last_revision = p_revision, last_changes = p_changes
    where token_hash = client.token_hash;
  return jsonb_build_object('status','applied','revision',p_revision);
end; $$;

revoke all on function public.mystock_apply_amba(text,bigint,jsonb) from public, anon, authenticated;
grant execute on function public.mystock_apply_amba(text,bigint,jsonb) to anon;
commit;
