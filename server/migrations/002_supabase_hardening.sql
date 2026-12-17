-- Protección para bases administradas que exponen el esquema public por una API automática
-- (por ejemplo, Supabase con PostgREST). Toda lectura y escritura debe pasar por el servidor
-- de la app, que valida la sesión y la firma por PIN.
--
-- 1. Se activa Row Level Security sin políticas: los roles de la API automática no ven ni
--    escriben nada. El servidor se conecta como dueño de las tablas y no se ve afectado.
-- 2. Si existen los roles anon y authenticated (Supabase), se les retiran los permisos.
-- En un PostgreSQL propio esto no cambia nada.

do $$
declare t text;
begin
  foreach t in array array['organizations','users','templates','logbooks','records','record_versions',
                           'seals','seal_timestamps','incidents','schema_migrations'] loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I enable row level security', t);
    end if;
  end loop;

  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema public from anon';
    execute 'revoke all on all sequences in schema public from anon';
    execute 'revoke all on all functions in schema public from anon';
    execute 'alter default privileges in schema public revoke all on tables from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on all tables in schema public from authenticated';
    execute 'revoke all on all sequences in schema public from authenticated';
    execute 'revoke all on all functions in schema public from authenticated';
    execute 'alter default privileges in schema public revoke all on tables from authenticated';
  end if;
end $$;

-- La vista se evalúa con los permisos de quien consulta, no de su dueño.
alter view record_current set (security_invoker = true);
