-- Install before the ownership migrations. The initial pause prevents old
-- installed clients from writing across non-atomic schema and Edge changes.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.dog_migration_write_control (
  singleton boolean primary key default true check (singleton),
  writes_paused boolean not null default true
);
insert into private.dog_migration_write_control (singleton, writes_paused)
values (true, true);
revoke all on private.dog_migration_write_control from public, anon, authenticated;

create or replace function public.set_dog_migration_writes_paused(p_paused boolean)
returns boolean
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
  if auth.role() is distinct from 'service_role' or p_paused is null then
    raise exception 'service_role_required' using errcode = '42501';
  end if;
  -- The row lock serializes the switch with guarded writes.
  update private.dog_migration_write_control
  set writes_paused = p_paused
  where singleton = true;
  if not found then
    raise exception 'dog_migration_control_missing';
  end if;
  return p_paused;
end;
$$;

create or replace function public.assert_dog_migration_writes_open()
returns boolean
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_paused boolean;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service_role_required' using errcode = '42501';
  end if;
  select writes_paused into v_paused
  from private.dog_migration_write_control where singleton = true
  for share;
  if v_paused is distinct from false then
    raise exception 'dog_migration_writes_paused' using errcode = '42501';
  end if;
  return true;
end;
$$;

create or replace function private.guard_dog_migration_write()
returns trigger
language plpgsql
security definer
set search_path = public, private, storage, pg_temp
as $$
declare
  v_paused boolean;
  v_old_dog_object boolean := false;
  v_new_dog_object boolean := false;
begin
  -- Direct migration connections and the service-role copy worker are trusted.
  if session_user in ('postgres', 'supabase_admin') or auth.role() = 'service_role' then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_table_schema = 'storage' and tg_table_name = 'objects' then
    if tg_op in ('UPDATE', 'DELETE') then
      v_old_dog_object := old.bucket_id = 'dogs' or (
        old.bucket_id = 'users' and
        old.name ~ '^[0-9a-f-]{36}/dogs/[0-9a-f-]{36}/(primary|other)/[^/]+$'
      );
    end if;
    if tg_op in ('INSERT', 'UPDATE') then
      v_new_dog_object := new.bucket_id = 'dogs' or (
        new.bucket_id = 'users' and
        new.name ~ '^[0-9a-f-]{36}/dogs/[0-9a-f-]{36}/(primary|other)/[^/]+$'
      );
    end if;
    if not v_old_dog_object and not v_new_dog_object then
      if tg_op = 'DELETE' then
        return old;
      end if;
      return new;
    end if;
  end if;

  select writes_paused into v_paused
  from private.dog_migration_write_control where singleton = true
  for share;
  if v_paused is distinct from false then
    raise exception 'dog_migration_writes_paused' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger guard_dog_migration_write
before insert or update or delete on public.dogs
for each row execute function private.guard_dog_migration_write();
create trigger guard_dog_image_migration_write
before insert or update or delete on public.dog_images
for each row execute function private.guard_dog_migration_write();
create trigger guard_dog_member_migration_write
before insert or update or delete on public.dog_members
for each row execute function private.guard_dog_migration_write();
create trigger guard_dog_invite_migration_write
before insert or update or delete on public.dog_invites
for each row execute function private.guard_dog_migration_write();
-- Auth deletion cascades to the profile, so this also rejects an in-flight
-- account deletion that passed the Edge check just before the pause switched.
create trigger guard_profile_migration_delete
before delete on public.users
for each row execute function private.guard_dog_migration_write();
create trigger guard_dog_storage_migration_write
before insert or update or delete on storage.objects
for each row execute function private.guard_dog_migration_write();

revoke all on function public.set_dog_migration_writes_paused(boolean)
  from public, anon, authenticated;
revoke all on function public.assert_dog_migration_writes_open()
  from public, anon, authenticated;
revoke all on function private.guard_dog_migration_write()
  from public, anon, authenticated;
grant execute on function public.set_dog_migration_writes_paused(boolean)
  to service_role;
grant execute on function public.assert_dog_migration_writes_open()
  to service_role;
