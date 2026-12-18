-- Organigrama, permisos por giro y control de machotes (ISO/IEC 17025:2017, 8.3).
--
-- Giro (division): 'laboratorio' (análisis y laboratorio) o 'muestreo'.
-- Roles:
--   analista            captura en su área
--   gerente_area        revisa su área y aprueba enmiendas de su área
--   calidad             gerente de calidad de un giro: crea y revisa machotes, ve todo su giro
--   jefe                jefatura de un giro: firma final de machotes, ve todo su giro
--   calidad_documental  gerente de calidad de documentación ISO: ve todo, crea machotes
--   auditor             solo consulta
--   admin               administración del sistema

-- ---------------------------------------------------------------------------
-- Áreas
-- ---------------------------------------------------------------------------

create table areas (
  id        uuid primary key default gen_random_uuid(),
  org_id    uuid not null references organizations(id),
  name      text not null,
  division  text not null check (division in ('laboratorio','muestreo')),
  unique (org_id, name)
);
alter table areas enable row level security;

-- Configuración por laboratorio (flujo de firmas de machotes, etc.).
alter table organizations add column settings jsonb not null default jsonb_build_object(
  'templateApproval', jsonb_build_array(
    jsonb_build_object('role', 'calidad', 'meaning', 'Revisó'),
    jsonb_build_object('role', 'jefe', 'meaning', 'Aprobó')
  )
);

-- ---------------------------------------------------------------------------
-- Usuarios: puesto, área y giro
-- ---------------------------------------------------------------------------

alter table users drop constraint users_role_check;
update users set role = 'gerente_area' where role = 'supervisor';
alter table users add constraint users_role_check
  check (role in ('analista','gerente_area','calidad','jefe','calidad_documental','auditor','admin'));
alter table users add column title text;
alter table users add column area_id uuid references areas(id);
alter table users add column division text check (division in ('laboratorio','muestreo'));

-- ---------------------------------------------------------------------------
-- Bitácoras con área; machotes con su área
-- ---------------------------------------------------------------------------

alter table logbooks add column area_id uuid references areas(id);
alter table logbooks add column created_by uuid references users(id);
alter table templates add column area_id uuid references areas(id);
alter table templates add column created_by uuid references users(id);

-- Datos existentes: un área "General" de laboratorio para lo que no tenga área.
insert into areas (org_id, name, division)
  select id, 'General', 'laboratorio' from organizations;
update logbooks l set area_id = a.id from areas a where a.org_id = l.org_id and a.name = 'General' and l.area_id is null;
update users u set division = 'laboratorio' where u.division is null and u.role in ('calidad','jefe');
update users u set area_id = a.id from areas a
  where a.org_id = u.org_id and a.name = 'General' and u.area_id is null and u.role in ('analista','gerente_area');
alter table logbooks alter column area_id set not null;

-- ---------------------------------------------------------------------------
-- Borradores de machote (editables) y sus firmas (inmutables)
-- ---------------------------------------------------------------------------

create table template_drafts (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references organizations(id),
  code           text not null,
  name           text not null,
  area_id        uuid not null references areas(id),
  definition     jsonb not null,
  status         text not null default 'borrador'
                 check (status in ('borrador','en_revision','publicado','descartado')),
  base_template  uuid references templates(id),     -- versión vigente de la que parte (si es un cambio)
  published_template uuid references templates(id),
  round          int  not null default 0,               -- vuelta de revisión: sube cada vez que se envía
  last_comment   text,                                  -- último comentario de rechazo
  created_by     uuid not null references users(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
alter table template_drafts enable row level security;

-- Cada firma queda ligada a la huella exacta del contenido que se revisó.
create table template_approvals (
  id               bigserial primary key,
  draft_id         uuid not null references template_drafts(id),
  round            int  not null,
  step             int  not null,
  role             text not null,
  meaning          text not null,
  decision         text not null check (decision in ('aprobado','rechazado')),
  comment          text,
  definition_hash  text not null,
  user_id          uuid not null references users(id),
  signed_at        timestamptz not null default now()
);
alter table template_approvals enable row level security;

create trigger template_approvals_no_update before update or delete on template_approvals
  for each row execute function forbid_mutation();
create trigger template_approvals_no_truncate before truncate on template_approvals
  for each statement execute function forbid_mutation();

create function definition_hash(d jsonb) returns text language sql immutable as $$
  select encode(sha256(convert_to(d::text, 'UTF8')), 'hex')
$$;

-- Un publicado o descartado ya no se edita.
create function drafts_before_update() returns trigger language plpgsql as $$
begin
  if old.status in ('publicado','descartado') then
    raise exception 'El machote ya fue % y no se puede modificar', old.status using errcode = 'P0001';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger template_drafts_bu before update on template_drafts for each row execute function drafts_before_update();
create trigger template_drafts_no_delete before delete on template_drafts for each row execute function forbid_mutation();

-- ---------------------------------------------------------------------------
-- Enmiendas: aprobadores con los roles nuevos
-- ---------------------------------------------------------------------------

create or replace function versions_before_insert() returns trigger language plpgsql as $$
declare
  rec       records;
  sealed    boolean;
  today     date;
  last_ver  int;
  prev      record_versions;
  author    users;
  approver  users;
begin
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
       or approver.role not in ('gerente_area','calidad','jefe','calidad_documental') then
      raise exception 'Una enmienda requiere la aprobación de un gerente de área, calidad o jefatura';
    end if;
    if approver.id = new.author_id then
      raise exception 'Quien solicita la enmienda no puede aprobarla';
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
  new.hash := version_hash(new.org_id, new.seq, new.record_id, rec.logbook_id, rec.folio, rec.record_day, new.version, new.kind,
                           new.data, new.computed, new.reason, new.author_id, new.approver_id, new.device_time, new.server_time,
                           new.prev_hash);
  return new;
end $$;

-- Permisos de la API automática (Supabase): también para las tablas nuevas.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema public from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on all tables in schema public from authenticated';
  end if;
end $$;
