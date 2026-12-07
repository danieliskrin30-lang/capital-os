create table capital_private.bot_drafts (
  owner_id uuid not null references capital_private.members(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  message_id bigint not null,
  operation jsonb not null,
  state text not null default 'pending' check (state in ('pending','approved','cancelled')),
  created_at timestamptz not null default now(),
  primary key(owner_id,id),
  unique(owner_id,message_id)
);
create table capital_private.deliveries (
  owner_id uuid not null references capital_private.members(id) on delete cascade,
  event_key text not null check (char_length(event_key) between 1 and 512),
  state text not null default 'sending' check(state in ('sending','sent','retry','unknown','failed')),
  attempts integer not null default 1 check(attempts between 1 and 3),
  updated_at timestamptz not null default now(),
  primary key(owner_id,event_key)
);
do $$
declare relation text;
begin
  foreach relation in array array['bot_drafts','deliveries'] loop
    execute format('revoke all on capital_private.%I from public, anon, authenticated, service_role',relation);
    execute format('grant select,insert,update,delete on capital_private.%I to capital_rpc',relation);
    execute format('alter table capital_private.%I enable row level security',relation);
    execute format('alter table capital_private.%I force row level security',relation);
    execute format('create policy capital_tenant on capital_private.%I to capital_rpc using (owner_id::text = current_setting(''capital.owner'', true)) with check (owner_id::text = current_setting(''capital.owner'', true))',relation);
  end loop;
end
$$;
grant create on schema public to capital_rpc;

create function public.capital_bot_session(verified_id text, session_digest text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare owner uuid;
begin
  select m.id into owner from capital_private.members m where m.telegram_id=verified_id;
  if owner is null then return jsonb_build_object('error','unknown_member'); end if;
  insert into capital_private.sessions(digest,owner_id,expires_at) values(session_digest,owner,now()+interval '3 minutes');
  return jsonb_build_object('owner',owner);
end
$$;

create function public.capital_bot_draft(session_digest text, action text, source_id bigint, draft_id uuid, payload jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  owner uuid := capital_private.owner_for_session(session_digest);
  item capital_private.bot_drafts%rowtype;
begin
  if owner is null then return jsonb_build_object('error','unauthorized'); end if;
  perform set_config('capital.owner',owner::text,true);
  if action='create' then
    delete from capital_private.bot_drafts where owner_id=owner and created_at<now()-interval '7 days';
    insert into capital_private.bot_drafts(owner_id,message_id,operation) values(owner,source_id,payload)
      on conflict(owner_id,message_id) do update set message_id=excluded.message_id returning * into item;
  elsif action in ('approve','cancel') then
    select * into item from capital_private.bot_drafts where owner_id=owner and id=draft_id and created_at>now()-interval '1 hour' for update;
    if item.id is null then return jsonb_build_object('error','expired'); end if;
    if item.state='pending' then
      update capital_private.bot_drafts set state=case when action='approve' then 'approved' else 'cancelled' end
        where owner_id=owner and id=item.id returning * into item;
    end if;
  else return jsonb_build_object('error','invalid_action'); end if;
  return jsonb_build_object('id',item.id,'operation',item.operation,'state',item.state);
end
$$;

create function public.capital_notification(session_digest text, delivery_key text, next_state text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare owner uuid := capital_private.owner_for_session(session_digest);
begin
  if owner is null then return jsonb_build_object('error','unauthorized'); end if;
  perform set_config('capital.owner',owner::text,true);
  if next_state='claim' then
    insert into capital_private.deliveries(owner_id,event_key) values(owner,delivery_key)
    on conflict(owner_id,event_key) do update set state='sending',attempts=capital_private.deliveries.attempts+1,updated_at=now()
      where capital_private.deliveries.state='retry' and capital_private.deliveries.attempts<3;
    return jsonb_build_object('claimed',found);
  end if;
  if next_state in ('sent','retry','unknown','failed') then
    update capital_private.deliveries set state=next_state,updated_at=now()
      where owner_id=owner and event_key=delivery_key and state='sending';
    return jsonb_build_object('updated',found);
  end if;
  return jsonb_build_object('error','invalid_state');
end
$$;

do $$
declare fn regprocedure;
begin
  foreach fn in array array['public.capital_bot_session(text,text)'::regprocedure,
    'public.capital_bot_draft(text,text,bigint,uuid,jsonb)'::regprocedure,'public.capital_notification(text,text,text)'::regprocedure]
  loop
    execute format('alter function %s owner to capital_rpc',fn);
    execute format('revoke all on function %s from public, anon, authenticated, service_role',fn);
    execute format('grant execute on function %s to service_role',fn);
  end loop;
end
$$;
revoke create on schema public from capital_rpc;
