create extension if not exists pg_cron;
create extension if not exists pg_net;
create extension if not exists supabase_vault with schema vault;

do $$
begin
  if not exists(select 1 from vault.secrets where name='capital_notifications_runner') then
    perform vault.create_secret(replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-',''),'capital_notifications_runner');
  end if;
end
$$;

create function public.capital_cron_guard(provided text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('allow',exists(select 1 from vault.decrypted_secrets
    where name='capital_notifications_runner' and decrypted_secret=provided))
$$;
revoke all on function public.capital_cron_guard(text) from public,anon,authenticated,service_role;
grant execute on function public.capital_cron_guard(text) to service_role;

select cron.schedule('capital-os-notifications','*/15 * * * *',
  $job$
  select net.http_post(
    url:='https://hfglwqmnmedtjjkjyoqz.supabase.co/functions/v1/capital-api/notifications',
    headers:=jsonb_build_object('Content-Type','application/json','x-capital-cron',
      (select decrypted_secret from vault.decrypted_secrets where name='capital_notifications_runner')),
    body:='{}'::jsonb,
    timeout_milliseconds:=30000
  ) where exists(select 1 from capital_private.workspaces where document#>>'{snapshot,automation,notifications,enabled}'='true');
  $job$
);
