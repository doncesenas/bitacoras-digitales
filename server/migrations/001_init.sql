-- Bitácoras digitales: esquema inicial.
--
-- Principios (ISO/IEC 17025:2017 7.5.2, 7.11.3 y 8.4):
--   1. Nada se borra ni se sobrescribe. Toda captura, corrección, firma o enmienda es
--      una fila nueva en record_versions.
--   2. Cada fila lleva la huella (SHA-256) de la fila anterior del laboratorio: alterar
--      una sola rompe la cadena desde ese punto (verify_chain lo detecta).
--   3. Un registro se puede corregir solo el mismo día (hora local del laboratorio).
--      Después queda sellado y solo admite enmiendas aprobadas por un supervisor,
--      que nunca reemplazan al dato original.
--   4. Las reglas viven en la base de datos (triggers), no solo en la API, para que
--      ningún cliente pueda saltárselas.

-- Solo funciones nativas de PostgreSQL 13+ (gen_random_uuid, sha256): no requiere extensiones,
-- así funciona igual en un PostgreSQL propio o administrado (Supabase, RDS, etc.).

-- ---------------------------------------------------------------------------
-- Catálogos
-- ---------------------------------------------------------------------------

create table organizations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  timezone    text not null default 'America/Monterrey',
  created_at  timestamptz not null default now()
);

create table users (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations(id),
  name        text not null,
  initials    text not null,
  email       text not null unique,
  role        text not null check (role in ('analista','supervisor','calidad','auditor','admin')),
  pin_hash    text not null,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

-- Plantillas versionadas. Una versión aprobada nunca cambia: un cambio es una versión nueva.
create table templates (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id),
  code         text not null,
  version      int  not null,
  name         text not null,
  area         text not null,
  definition   jsonb not null,
  approved_by  uuid not null references users(id),
  approved_at  timestamptz not null default now(),
  unique (org_id, code, version)
);

-- Un "libro" de bitácora: lo que en papel es el cuaderno con su etiqueta (p. ej. PM-DPH-037).
create table logbooks (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations(id),
  template_id  uuid not null references templates(id),
  code         text not null,
  title        text not null,
  equipment    text,
  opened_at    timestamptz not null default now(),
  unique (org_id, code)
);

-- ---------------------------------------------------------------------------
-- Registros (cada registro = una "página" de la bitácora)
-- ---------------------------------------------------------------------------

create table records (
  id           uuid primary key,              -- lo genera el dispositivo: permite reenviar sin duplicar
  org_id       uuid not null references organizations(id),
  logbook_id   uuid not null references logbooks(id),
  folio        int  not null,                 -- consecutivo por libro, como el número de página
  record_day   date not null,                 -- día local del laboratorio en que se creó
  created_by   uuid not null references users(id),
  created_at   timestamptz not null default now(),
  unique (logbook_id, folio)
);

create table record_versions (
  id           bigserial primary key,
  org_id       uuid not null references organizations(id),
  record_id    uuid not null references records(id),
  version      int  not null,
  kind         text not null check (kind in ('create','correct','sign','amend')),
  data         jsonb,                         -- datos capturados (null en firmas)
  computed     jsonb,                         -- cálculos y resultado "Cumple" al momento de guardar
  reason       text,                          -- motivo de corrección/enmienda o significado de la firma
  author_id    uuid not null references users(id),
  approver_id  uuid references users(id),     -- supervisor que aprueba una enmienda
  device_time  timestamptz,                   -- hora del dispositivo (captura sin internet)
  server_time  timestamptz not null default now(),
  seq          bigint not null,               -- posición en la cadena del laboratorio
  prev_hash    text not null,
  hash         text not null,
  unique (record_id, version),
  unique (org_id, seq)
);

create index record_versions_record_idx on record_versions (record_id, version desc);
create index record_versions_data_idx on record_versions using gin (data jsonb_path_ops);

-- Sello diario: la huella de la última fila del día compromete a todas las anteriores.
create table seals (
  id           bigserial primary key,
  org_id       uuid not null references organizations(id),
  day          date not null,
  upto_seq     bigint not null,
  root_hash    text not null,
  sealed_at    timestamptz not null default now(),
  unique (org_id, day)
);

-- Constancias de sello de tiempo (RFC 3161 / NOM-151) de un PSC, guardadas aparte.
create table seal_timestamps (
  id           bigserial primary key,
  seal_id      bigint not null references seals(id),
  provider     text not null,
  token        bytea not null,
  received_at  timestamptz not null default now()
);

-- Fallas del sistema (17025 7.11.3 e).
create table incidents (
  id           bigserial primary key,
  org_id       uuid references organizations(id),
  occurred_at  timestamptz not null default now(),
  kind         text not null,
  detail       text not null
);

-- ---------------------------------------------------------------------------
-- Candado 1: ninguna fila de registros, versiones, sellos o plantillas se modifica o borra
-- ---------------------------------------------------------------------------

create function forbid_mutation() returns trigger language plpgsql as $$
begin
  raise exception 'Registro inmutable: % en % no está permitido. Use una corrección o enmienda.',
    tg_op, tg_table_name using errcode = 'P0001';
end $$;

do $$
declare t text;
begin
  foreach t in array array['records','record_versions','seals','seal_timestamps','templates','incidents'] loop
    execute format('create trigger %I_no_update before update or delete on %I for each row execute function forbid_mutation()', t, t);
    execute format('create trigger %I_no_truncate before truncate on %I for each statement execute function forbid_mutation()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Utilidades
-- ---------------------------------------------------------------------------

create function org_today(p_org uuid) returns date language sql stable as $$
  select (now() at time zone o.timezone)::date from organizations o where o.id = p_org
$$;

create function utc_text(t timestamptz) returns text language sql immutable as $$
  select coalesce(to_char(t at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), '')
$$;

-- La huella de una versión (incluye la identidad de su registro: libro, folio y día). Se usa al insertar y al verificar: debe ser la misma función.
create function version_hash(
  p_org uuid, p_seq bigint, p_record uuid, p_logbook uuid, p_folio int, p_day date,
  p_version int, p_kind text, p_data jsonb, p_computed jsonb,
  p_reason text, p_author uuid, p_approver uuid, p_device timestamptz, p_server timestamptz, p_prev text
) returns text language sql immutable as $$
  select encode(sha256(convert_to(concat_ws('|',
    p_org::text, p_seq::text, p_record::text, p_logbook::text, p_folio::text, p_day::text,
    p_version::text, p_kind,
    coalesce(p_data::text, ''), coalesce(p_computed::text, ''), coalesce(p_reason, ''),
    p_author::text, coalesce(p_approver::text, ''), utc_text(p_device), utc_text(p_server), p_prev
  ), 'UTF8')), 'hex')
$$;

-- ---------------------------------------------------------------------------
-- Registros: folio y día local los pone la base, no el cliente
-- ---------------------------------------------------------------------------

create function records_before_insert() returns trigger language plpgsql as $$
declare lb logbooks;
begin
  select * into lb from logbooks where id = new.logbook_id for update;
  if lb.org_id is distinct from new.org_id then
    raise exception 'La bitácora no pertenece al laboratorio';
  end if;
  if not exists (select 1 from users where id = new.created_by and org_id = new.org_id and active) then
    raise exception 'Usuario no válido para este laboratorio';
  end if;
  new.created_at := now();
  new.record_day := org_today(new.org_id);
  new.folio := coalesce((select max(folio) from records where logbook_id = new.logbook_id), 0) + 1;
  return new;
end $$;

create trigger records_bi before insert on records for each row execute function records_before_insert();

-- ---------------------------------------------------------------------------
-- Candado 2: reglas de corrección, firma y enmienda + cadena de huellas
-- ---------------------------------------------------------------------------

create function versions_before_insert() returns trigger language plpgsql as $$
declare
  rec       records;
  sealed    boolean;
  today     date;
  last_ver  int;
  prev      record_versions;
  author    users;
  approver  users;
begin
  -- Una sola escritura a la vez por laboratorio: la cadena no admite huecos ni bifurcaciones.
  perform pg_advisory_xact_lock(hashtext('chain:' || new.org_id::text));

  select * into rec from records where id = new.record_id;
  if rec.id is null or rec.org_id <> new.org_id then
    raise exception 'Registro no encontrado en este laboratorio';
  end if;

  select * into author from users where id = new.author_id;
  if author.id is null or author.org_id <> new.org_id or not author.active then
    raise exception 'Usuario no válido para este laboratorio';
  end if;

  today  := org_today(new.org_id);
  sealed := exists (select 1 from seals where org_id = new.org_id and day = rec.record_day);
  select coalesce(max(version), 0) into last_ver from record_versions where record_id = new.record_id;

  new.version := last_ver + 1;
  new.server_time := now();

  if new.kind = 'create' then
    if new.version <> 1 then raise exception 'El registro ya existe'; end if;
    if new.author_id <> rec.created_by then raise exception 'Solo quien crea el registro hace la primera captura'; end if;
    if new.data is null then raise exception 'La captura no tiene datos'; end if;
  elsif new.version = 1 then
    raise exception 'La primera versión de un registro debe ser una captura';
  elsif new.kind = 'correct' then
    if sealed or rec.record_day <> today then
      raise exception 'Registro sellado: después del día de captura solo se permiten enmiendas aprobadas';
    end if;
    if new.data is null then raise exception 'La corrección no tiene datos'; end if;
    if coalesce(btrim(new.reason), '') = '' then raise exception 'Toda corrección requiere un motivo'; end if;
  elsif new.kind = 'amend' then
    if not sealed and rec.record_day = today then
      raise exception 'El registro sigue abierto: use una corrección';
    end if;
    if new.data is null then raise exception 'La enmienda no tiene datos'; end if;
    if coalesce(btrim(new.reason), '') = '' then raise exception 'Toda enmienda requiere un motivo'; end if;
    select * into approver from users where id = new.approver_id;
    if approver.id is null or approver.org_id <> new.org_id or not approver.active
       or approver.role not in ('supervisor','calidad') then
      raise exception 'Una enmienda requiere la aprobación de un supervisor o responsable de calidad';
    end if;
  elsif new.kind = 'sign' then
    if new.data is not null or new.computed is not null then raise exception 'Una firma no lleva datos'; end if;
    if coalesce(btrim(new.reason), '') = '' then raise exception 'La firma debe indicar su significado'; end if;
    if exists (select 1 from record_versions where record_id = new.record_id and kind = 'sign'
                 and author_id = new.author_id and reason = new.reason
                 and version > coalesce((select max(version) from record_versions
                                          where record_id = new.record_id and kind <> 'sign'), 0)) then
      raise exception 'Esta versión ya tiene esa firma de este usuario';
    end if;
  end if;

  select * into prev from record_versions where org_id = new.org_id order by seq desc limit 1;
  new.seq := coalesce(prev.seq, 0) + 1;
  new.prev_hash := coalesce(prev.hash, 'GENESIS');
  new.hash := version_hash(new.org_id, new.seq, new.record_id, rec.logbook_id, rec.folio, rec.record_day, new.version, new.kind, new.data, new.computed,
                           new.reason, new.author_id, new.approver_id, new.device_time, new.server_time, new.prev_hash);
  return new;
end $$;

create trigger record_versions_bi before insert on record_versions
  for each row execute function versions_before_insert();

-- ---------------------------------------------------------------------------
-- Sellado diario
-- ---------------------------------------------------------------------------

-- Sella un día ya terminado. Idempotente.
create function seal_day(p_org uuid, p_day date) returns seals language plpgsql as $$
declare s seals; last record_versions; tz text;
begin
  perform pg_advisory_xact_lock(hashtext('chain:' || p_org::text));
  if p_day >= org_today(p_org) then
    raise exception 'Solo se sellan días terminados';
  end if;
  select * into s from seals where org_id = p_org and day = p_day;
  if s.id is not null then return s; end if;
  select timezone into tz from organizations where id = p_org;
  select * into last from record_versions
    where org_id = p_org and (server_time at time zone tz)::date <= p_day
    order by seq desc limit 1;
  insert into seals (org_id, day, upto_seq, root_hash)
    values (p_org, p_day, coalesce(last.seq, 0), coalesce(last.hash, 'GENESIS'))
    returning * into s;
  return s;
end $$;

-- Sella todos los días terminados que tengan registros y no estén sellados.
create function seal_pending(p_org uuid) returns int language plpgsql as $$
declare d date; n int := 0;
begin
  for d in
    select distinct r.record_day from records r
     where r.org_id = p_org and r.record_day < org_today(p_org)
       and not exists (select 1 from seals s where s.org_id = p_org and s.day = r.record_day)
     order by 1
  loop
    perform seal_day(p_org, d);
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Verificación de integridad (botón "Verificar integridad" para el auditor)
-- ---------------------------------------------------------------------------

create function verify_chain(p_org uuid)
returns table (checked bigint, seals_checked bigint, ok boolean, broken_seq bigint, problem text)
language plpgsql stable as $$
declare v record; expected_prev text := 'GENESIS'; expected_seq bigint := 1; n bigint := 0;
        s seals; ns bigint := 0; h text;
begin
  for v in select rv.*, r.logbook_id, r.folio, r.record_day
             from record_versions rv left join records r on r.id = rv.record_id
            where rv.org_id = p_org order by rv.seq loop
    n := n + 1;
    if v.seq <> expected_seq then
      return query select n, ns, false, v.seq, format('Falta la posición %s de la cadena', expected_seq); return;
    end if;
    if v.prev_hash <> expected_prev then
      return query select n, ns, false, v.seq, 'La huella anterior no coincide'; return;
    end if;
    if v.folio is null or version_hash(v.org_id, v.seq, v.record_id, v.logbook_id, v.folio, v.record_day, v.version, v.kind, v.data, v.computed, v.reason,
                    v.author_id, v.approver_id, v.device_time, v.server_time, v.prev_hash) <> v.hash then
      return query select n, ns, false, v.seq, 'El contenido no coincide con su huella (dato alterado)'; return;
    end if;
    expected_prev := v.hash;
    expected_seq := v.seq + 1;
  end loop;

  for s in select * from seals where org_id = p_org order by day loop
    ns := ns + 1;
    select hash into h from record_versions where org_id = p_org and seq = s.upto_seq;
    if coalesce(h, 'GENESIS') <> s.root_hash then
      return query select n, ns, false, s.upto_seq, format('El sello del %s no coincide con la cadena', s.day); return;
    end if;
  end loop;

  return query select n, ns, true, null::bigint, null::text;
end $$;

-- ---------------------------------------------------------------------------
-- Vista: estado vigente de cada registro
-- ---------------------------------------------------------------------------

create view record_current as
select
  r.id, r.org_id, r.logbook_id, r.folio, r.record_day, r.created_by, r.created_at,
  cur.version        as data_version,
  cur.kind           as data_kind,
  cur.data,
  cur.computed,
  (cur.computed ->> 'complies')::boolean as complies,
  (select count(*) from record_versions x where x.record_id = r.id and x.kind in ('correct','amend')) as changes,
  exists (select 1 from seals s where s.org_id = r.org_id and s.day = r.record_day) as sealed,
  coalesce((select jsonb_agg(jsonb_build_object('role', u.role, 'name', u.name, 'initials', u.initials,
                                                'meaning', x.reason, 'at', x.server_time) order by x.seq)
              from record_versions x join users u on u.id = x.author_id
             where x.record_id = r.id and x.kind = 'sign' and x.version > cur.version), '[]'::jsonb) as signatures
from records r
join lateral (
  select * from record_versions v
   where v.record_id = r.id and v.kind <> 'sign'
   order by v.version desc limit 1
) cur on true;
