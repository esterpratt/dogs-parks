-- Process future private-photo and dog cleanup jobs without relying on a Mac
-- or on the app being open. Only the scheduled worker's narrow secret is sent
-- through pg_net; the Edge function keeps the service-role key in its runtime.
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- The three Vault values are configured independently for each environment.
-- The job stays idle until all values exist and the migration gate is open.
select cron.schedule(
  'klavhub-dog-storage-worker',
  '* * * * *',
  $job$
  with worker_credentials as (
    select
      max(decrypted_secret) filter (where name = 'klavhub_dog_worker_url') as url,
      max(decrypted_secret) filter (where name = 'klavhub_dog_worker_gateway_jwt') as gateway_jwt,
      max(decrypted_secret) filter (where name = 'klavhub_dog_worker_invoker_secret') as invoker_secret
    from vault.decrypted_secrets
    where name in ('klavhub_dog_worker_url', 'klavhub_dog_worker_gateway_jwt', 'klavhub_dog_worker_invoker_secret')
    having count(*) = 3
  )
  select net.http_post(
    url := credentials.url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || credentials.gateway_jwt,
      'x-klavhub-worker-invoker', credentials.invoker_secret
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
  from worker_credentials credentials
  where credentials.url ~ '^https://[a-z0-9]+[.]supabase[.]co/functions/v1/process-dog-storage-jobs$'
    and credentials.gateway_jwt is not null
    and credentials.invoker_secret is not null
    and exists (
      select 1 from private.dog_migration_write_control
      where singleton and not writes_paused
    )
    and exists (
      select 1 from private.storage_jobs
      where state = 'PENDING' and available_at <= now()
    );
  $job$
);
