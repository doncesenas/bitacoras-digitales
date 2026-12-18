-- La 003 agregó templates.area_id pero no se la asignó a los machotes que ya existían.
-- Sin área, no se puede crear una versión nueva de ellos ni filtrar quién los ve.
--
-- Los machotes son inmutables (trigger templates_no_update). Aquí, por única vez y solo para
-- llenar la columna nueva donde está vacía, se suspende ese trigger dentro de esta misma
-- transacción. No se toca el contenido aprobado (definition, versión, aprobación).

alter table templates disable trigger templates_no_update;

-- 1) Un área con el mismo nombre que el texto de área del machote.
update templates t set area_id = a.id from areas a
 where t.area_id is null and a.org_id = t.org_id and lower(a.name) = lower(t.area) and a.name <> 'General';

-- 2) El área de las bitácoras abiertas con ese machote (cualquier versión del mismo código).
update templates t set area_id = (
  select l.area_id from logbooks l join templates x on x.id = l.template_id
   where x.org_id = t.org_id and x.code = t.code and l.area_id is not null
     and l.area_id not in (select id from areas where name = 'General')
   order by l.opened_at limit 1)
 where t.area_id is null;

-- 3) Lo que quede, al área "General" que creó la 003.
update templates t set area_id = a.id from areas a
 where t.area_id is null and a.org_id = t.org_id and a.name = 'General';

alter table templates enable trigger templates_no_update;
