create role capital_rpc nologin noinherit nobypassrls;
grant capital_rpc to postgres;

create schema capital_private;
revoke all on schema capital_private from public, anon, authenticated, service_role;
grant usage, create on schema capital_private to capital_rpc;
grant usage, create on schema public to capital_rpc;

create table capital_private.members (
  id uuid primary key default gen_random_uuid(),
  telegram_id text not null unique check (telegram_id ~ '^[1-9][0-9]{0,15}$'),
  created_at timestamptz not null default now()
);
create table capital_private.replayed_init (
  digest text primary key check (digest ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null
);
create table capital_private.sessions (
  digest text primary key check (digest ~ '^[0-9a-f]{64}$'),
  owner_id uuid not null references capital_private.members(id) on delete cascade,
  expires_at timestamptz not null
);
create index on capital_private.sessions(owner_id);
create index on capital_private.sessions(expires_at);
create index on capital_private.replayed_init(expires_at);

create table capital_private.workspaces (
  owner_id uuid primary key references capital_private.members(id) on delete cascade,
  revision integer not null default 0 check (revision >= 0),
  document jsonb check (document is null or (jsonb_typeof(document) = 'object' and document->>'formatVersion' = '1' and document->>'currency' = 'KZT')),
  modified_at timestamptz not null default now()
);
create table capital_private.accounts (
  owner_id uuid not null references capital_private.workspaces(owner_id) on delete cascade,
  id text not null,
  primary key (owner_id,id)
);
create table capital_private.categories (
  owner_id uuid not null references capital_private.workspaces(owner_id) on delete cascade,
  id text not null,
  primary key (owner_id,id)
);
create table capital_private.liabilities (
  owner_id uuid not null references capital_private.workspaces(owner_id) on delete cascade,
  id text not null,
  primary key (owner_id,id)
);
create table capital_private.operation_versions (
  owner_id uuid not null references capital_private.workspaces(owner_id) on delete cascade,
  transaction_id text not null,
  version integer not null check (version > 0),
  recorded_at timestamptz not null,
  effective_date date not null,
  kind text not null check (kind in ('opening','adjustment','income','expense','transfer','refund','borrow','repay','opening_debt')),
  amount bigint not null check (amount <> 0 and (amount > 0 or kind in ('opening','adjustment'))),
  account_id text,
  destination_id text,
  category_id text,
  liability_id text,
  void boolean not null,
  primary key (owner_id,transaction_id,version),
  foreign key (owner_id,account_id) references capital_private.accounts(owner_id,id),
  foreign key (owner_id,destination_id) references capital_private.accounts(owner_id,id),
  foreign key (owner_id,category_id) references capital_private.categories(owner_id,id),
  foreign key (owner_id,liability_id) references capital_private.liabilities(owner_id,id)
);
create index on capital_private.operation_versions(owner_id,effective_date,transaction_id);
create table capital_private.receipts (
  owner_id uuid not null references capital_private.workspaces(owner_id) on delete cascade,
  command_id uuid not null,
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  revision integer not null check (revision > 0),
  primary key (owner_id,command_id)
);

revoke all on all tables in schema capital_private from public, anon, authenticated, service_role;
grant select,insert,update,delete on all tables in schema capital_private to capital_rpc;
do $policies$
declare
  relation text;
begin
  foreach relation in array array['members','replayed_init','sessions','workspaces','accounts','categories','liabilities','operation_versions','receipts']
  loop
    execute format('alter table capital_private.%I enable row level security', relation);
    execute format('alter table capital_private.%I force row level security', relation);
    if relation in ('members','replayed_init','sessions') then
      execute format('create policy capital_server_credential on capital_private.%I to capital_rpc using (true) with check (true)',relation);
    else
      execute format('create policy capital_tenant on capital_private.%I to capital_rpc using (owner_id::text = current_setting(''capital.owner'', true)) with check (owner_id::text = current_setting(''capital.owner'', true))',relation);
    end if;
  end loop;
end
$policies$;

create function capital_private.owner_for_session(session_digest text)
returns uuid language sql stable set search_path = ''
as $$
  select s.owner_id from capital_private.sessions s where s.digest = session_digest and s.expires_at > now()
$$;
alter function capital_private.owner_for_session(text) owner to capital_rpc;
revoke all on function capital_private.owner_for_session(text) from public;

-- Only the edge function can invoke this procedure. It verifies Telegram before calling it.
create function public.capital_begin(verified_id text, telegram_digest text, session_digest text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare owner uuid;
begin
  delete from capital_private.replayed_init where expires_at <= now();
  delete from capital_private.sessions where expires_at <= now();
  insert into capital_private.replayed_init(digest,expires_at)
    values (telegram_digest,now() + interval '6 minutes') on conflict do nothing;
  if not found then return jsonb_build_object('error','replay'); end if;
  insert into capital_private.members(telegram_id) values (verified_id)
    on conflict (telegram_id) do update set telegram_id = excluded.telegram_id returning id into owner;
  insert into capital_private.sessions(digest,owner_id,expires_at) values(session_digest,owner,now()+interval '60 minutes');
  perform set_config('capital.owner',owner::text,true);
  insert into capital_private.workspaces(owner_id) values(owner) on conflict do nothing;
  return jsonb_build_object('owner',owner);
end
$$;
create function public.capital_read(session_digest text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare owner uuid := capital_private.owner_for_session(session_digest);
begin
  if owner is null then return jsonb_build_object('error','unauthorized'); end if;
  perform set_config('capital.owner',owner::text,true);
  return (select jsonb_build_object('revision',w.revision,'document',w.document) from capital_private.workspaces w where w.owner_id=owner);
end
$$;
create function public.capital_rotate(session_digest text, replacement text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare owner uuid;
begin
  delete from capital_private.sessions s where s.digest=session_digest and s.expires_at > now() returning s.owner_id into owner;
  if owner is null then return jsonb_build_object('error','unauthorized'); end if;
  insert into capital_private.sessions(digest,owner_id,expires_at) values(replacement,owner,now()+interval '60 minutes');
  return jsonb_build_object('owner',owner);
end
$$;
create function public.capital_end(session_digest text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  delete from capital_private.sessions s where s.digest=session_digest;
  return jsonb_build_object('ended',true);
end
$$;

create function public.capital_write(
  session_digest text, expected_revision integer, request_id uuid, request_digest text, next_document jsonb, reset_history boolean
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  owner uuid := capital_private.owner_for_session(session_digest);
  current_revision integer;
  stored capital_private.receipts%rowtype;
  ledger jsonb := next_document #> '{snapshot,ledger}';
begin
  if owner is null then return jsonb_build_object('error','unauthorized'); end if;
  perform set_config('capital.owner',owner::text,true);
  select w.revision into current_revision from capital_private.workspaces w where w.owner_id=owner for update;
  select * into stored from capital_private.receipts r where r.owner_id=owner and r.command_id=request_id;
  if found then
    if stored.digest <> request_digest then return jsonb_build_object('error','reused_command'); end if;
    return jsonb_build_object('revision',stored.revision,'replayed',true);
  end if;
  if current_revision <> expected_revision then return jsonb_build_object('error','conflict','revision',current_revision); end if;
  if reset_history then
    delete from capital_private.operation_versions where owner_id=owner;
    delete from capital_private.accounts where owner_id=owner;
    delete from capital_private.categories where owner_id=owner;
    delete from capital_private.liabilities where owner_id=owner;
  end if;

  insert into capital_private.accounts(owner_id,id)
    select owner,a->>'id' from jsonb_array_elements(ledger->'accounts') a on conflict do nothing;
  insert into capital_private.categories(owner_id,id)
    select owner,c->>'id' from jsonb_array_elements(ledger->'categories') c on conflict do nothing;
  insert into capital_private.liabilities(owner_id,id)
    select owner,l->>'id' from jsonb_array_elements(ledger->'liabilities') l on conflict do nothing;
  insert into capital_private.operation_versions
    (owner_id,transaction_id,version,recorded_at,effective_date,kind,amount,account_id,destination_id,category_id,liability_id,void)
    select owner, t->>'id', (r->>'version')::integer, (r->>'recordedAt')::timestamptz,
      (op->>'date')::date, op->>'kind', (op->>'amount')::bigint, op->>'accountId', op->>'toAccountId',
      op->>'categoryId', op->>'liabilityId', (r->>'void')::boolean
    from jsonb_array_elements(ledger->'transactions') t
    cross join lateral jsonb_array_elements(t->'revisions') r
    cross join lateral (select r->'operation' as op) fields
    on conflict do nothing;

  current_revision := current_revision + 1;
  update capital_private.workspaces w set revision=current_revision,document=next_document,modified_at=now() where w.owner_id=owner;
  insert into capital_private.receipts(owner_id,command_id,digest,revision) values(owner,request_id,request_digest,current_revision);
  return jsonb_build_object('revision',current_revision,'replayed',false);
end
$$;
create function public.capital_receipt(session_digest text, request_id uuid, request_digest text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  owner uuid := capital_private.owner_for_session(session_digest);
  stored capital_private.receipts%rowtype;
begin
  if owner is null then return jsonb_build_object('error','unauthorized'); end if;
  perform set_config('capital.owner',owner::text,true);
  select * into stored from capital_private.receipts r where r.owner_id=owner and r.command_id=request_id;
  if not found then return jsonb_build_object('miss',true); end if;
  if stored.digest <> request_digest then return jsonb_build_object('error','reused_command'); end if;
  return jsonb_build_object('revision',stored.revision,'replayed',true);
end
$$;

do $privileges$
declare fn regprocedure;
begin
  foreach fn in array array[
    'public.capital_begin(text,text,text)'::regprocedure, 'public.capital_read(text)'::regprocedure,
    'public.capital_rotate(text,text)'::regprocedure, 'public.capital_end(text)'::regprocedure,
    'public.capital_write(text,integer,uuid,text,jsonb,boolean)'::regprocedure,
    'public.capital_receipt(text,uuid,text)'::regprocedure
  ]
  loop
    execute format('alter function %s owner to capital_rpc', fn);
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end
$privileges$;
revoke create on schema public from capital_rpc;
revoke create on schema capital_private from capital_rpc;
