/**
 * Genera el script ÚNICO para convertir el proyecto Supabase `whatxia-driver-v1`
 * en el staging de WhatXia, más su rollback y una consulta previa de solo lectura.
 *
 *   node scripts/staging/build-init-driver-v1.mjs
 *
 * Salida (ignorada por Git: incluye la semilla con hashes de contraseñas de prueba):
 *   supabase/staging/driver-v1/00_preflight_readonly.sql   consulta previa (no cambia nada)
 *   supabase/staging/driver-v1/10_init_staging.sql         inicialización en UNA transacción
 *   supabase/staging/driver-v1/90_rollback_staging.sql     deshace 10_ (también una transacción)
 *
 * No se conecta a ninguna base. Ver docs/driver-app/STAGING_DRIVER_V1.md.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { root } from "./guard.mjs";

const LEGACY = ["drivers", "driver_documents", "driver_vehicles"];
const LEGACY_SCHEMA = "legacy_v1";

// Tablas que crea el bootstrap (validado con PGlite: 65 archivos → 45 tablas).
export const EXPECTED_TABLES = [
  "app_role_permissions", "app_roles", "audit_logs", "bot_conversation_edges",
  "bot_conversation_node_media", "bot_conversation_nodes", "bot_conversation_tree_versions",
  "bot_conversation_trees", "bot_media_assets", "bot_message_categories", "bot_message_media",
  "bot_message_versions", "bot_messages", "bot_operational_status", "cities",
  "conversation_sessions", "conversation_tunnels", "document_reminders", "driver_app_auth_events",
  "driver_auth_sessions", "driver_location_points", "driver_phone_change_requests",
  "driver_profile_audits", "driver_referral_links", "driver_referrals", "driver_telemetry_devices",
  "drivers", "fare_rules", "holidays", "launch_program_activation_runs",
  "launch_program_city_launches", "launch_program_outbound_messages", "launch_programs",
  "passenger_ratings", "passengers", "referral_attributions", "referral_events", "referral_pending",
  "route_favorites", "taximeter_test_runs", "taximeter_test_sessions", "trip_cancellations",
  "trip_driver_exclusions", "trips", "tunnel_messages",
];
const CREATED_FUNCTIONS = [
  "public.deactivate_launch_program(uuid, text, text, uuid)",
];
const CREATED_BUCKETS = ["bot-cms-media"];

// Columnas de las que depende la app de conductor (migraciones 004…052 + extras).
const REQUIRED_COLUMNS = {
  drivers: ["id", "phone", "document_id", "password_hash", "status", "is_available", "city_id",
    "last_lat", "last_lng", "last_accuracy_m", "last_location_at", "expo_push_token", "auth_user_id"],
  driver_auth_sessions: ["phone", "driver_id", "token_hash", "app_token_expires_at", "app_token_issued_at"],
  trips: ["id", "status", "driver_id", "quoted_fare", "final_fare", "pickup_code_hash",
    "pickup_code_attempts", "pickup_code_verified_at"],
  trip_driver_exclusions: ["trip_id", "driver_id", "reason", "source"],
  driver_app_auth_events: ["subject_hash", "event", "driver_id"],
};

for (const script of ["build-seed.mjs", "build-bootstrap.mjs"]) {
  execFileSync(process.execPath, [path.join(root, "scripts", "staging", script)], { stdio: "ignore" });
}
const bootstrap = fs
  .readFileSync(path.join(root, "supabase", "staging", "bootstrap.sql"), "utf8")
  .replace(/^\s*(begin|commit)\s*;\s*$/gim, "-- ($1 retirado: transacción global)");
const files = (bootstrap.match(/^-- >>> /gm) ?? []).length;
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const sqlList = (xs) => xs.map((x) => `'${x}'`).join(", ");
const D = "$" + "$";

const outDir = path.join(root, "supabase", "staging", "driver-v1");
fs.mkdirSync(outDir, { recursive: true });

// ---------------------------------------------------------------- preflight
fs.writeFileSync(
  path.join(outDir, "00_preflight_readonly.sql"),
  `-- WhatXia staging sobre el proyecto Supabase whatxia-driver-v1: CONSULTA PREVIA.
-- SOLO LECTURA: no modifica nada. Ejecutar en SQL Editor y guardar el resultado.

select 'tabla' as tipo, schemaname || '.' || tablename as objeto, rowsecurity::text as detalle
  from pg_tables where schemaname not in ('pg_catalog', 'information_schema')
   and schemaname not like 'pg_%' and schemaname not in ('auth', 'storage', 'realtime', 'vault',
   'extensions', 'graphql', 'graphql_public', 'pgsodium', 'pgsodium_masks', 'supabase_functions',
   'supabase_migrations', 'net', 'cron', '_realtime', '_analytics')
union all
select 'filas', 'public.' || c, (xpath('/row/n/text()',
       query_to_xml(format('select count(*) as n from public.%I', c), false, true, '')))[1]::text
  from unnest(array[${sqlList(LEGACY)}]) as c where to_regclass('public.' || c) is not null
union all
select 'columna', table_name || '.' || column_name, data_type || coalesce(' default ' || column_default, '')
  from information_schema.columns where table_schema = 'public'
union all
select 'restricción', conrelid::regclass::text || '.' || conname, pg_get_constraintdef(oid)
  from pg_constraint where connamespace = 'public'::regnamespace
union all
select 'política', schemaname || '.' || tablename || '.' || policyname,
       cmd || ' roles=' || array_to_string(roles, ',') || ' using=' || coalesce(qual, '-')
  from pg_policies where schemaname = 'public'
union all
select 'trigger', event_object_table || '.' || trigger_name, action_timing || ' ' || event_manipulation || ' ' || action_statement
  from information_schema.triggers where trigger_schema = 'public'
union all
select 'función', p.oid::regprocedure::text, case when p.prosecdef then 'SECURITY DEFINER' else 'invoker' end
  from pg_proc p where p.pronamespace = 'public'::regnamespace
union all
select 'event trigger', evtname, evtevent || ' → ' || evtfoid::regproc::text || ' enabled=' || evtenabled::text
  from pg_event_trigger
union all
select 'tipo', t.typname, t.typtype::text from pg_type t
  where t.typnamespace = 'public'::regnamespace and t.typtype in ('e', 'c', 'd') and t.typrelid = 0
union all
select 'vista', schemaname || '.' || viewname, '' from pg_views where schemaname = 'public'
union all
select 'extensión', extname, extversion from pg_extension
union all
select 'esquema', nspname, '' from pg_namespace where nspname in ('${LEGACY_SCHEMA}', 'staging_meta')
union all
select 'bucket', id, public::text from storage.buckets
union all
select 'ya existe trips', coalesce(to_regclass('public.trips')::text, 'no'), ''
order by 1, 2;
`,
);

// ---------------------------------------------------------------- init
const legacyCountChecks = LEGACY.map(
  (t) => `  if to_regclass('public.${t}') is not null then
    execute 'select count(*) from public.${t}' into n;
    if n > 0 then raise exception 'ABORTADO: public.${t} tiene % filas (se esperaba 0).', n; end if;
  end if;`,
).join("\n");
const columnChecks = Object.entries(REQUIRED_COLUMNS)
  .flatMap(([t, cols]) =>
    cols.map(
      (c) => `  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = '${t}' and column_name = '${c}') then
    raise exception 'VALIDACIÓN: falta public.${t}.${c}'; end if;`,
    ),
  )
  .join("\n");

fs.writeFileSync(
  path.join(outDir, "10_init_staging.sql"),
  `-- =====================================================================
-- WhatXia — INICIALIZACIÓN DE STAGING sobre el proyecto Supabase whatxia-driver-v1
-- Generado: ${new Date().toISOString()} · commit ${commit} · ${files} migraciones
--
-- UNA sola transacción: si cualquier paso o validación falla, no queda nada aplicado.
-- Se niega a correr si:
--   * existe public.trips (producción o staging ya inicializado);
--   * no existe public.driver_vehicles (no es el proyecto whatxia-driver-v1);
--   * public tiene tablas distintas de ${LEGACY.join(", ")};
--   * alguna tabla heredada tiene filas.
-- Las tablas heredadas NO se borran: se mueven al esquema ${LEGACY_SCHEMA} con sus
-- políticas, triggers, índices y restricciones. Rollback: 90_rollback_staging.sql.
-- =====================================================================

begin;

set local statement_timeout = '15min';
set local lock_timeout = '10s';

-- 0. Comprobaciones previas ------------------------------------------------
do ${D}
declare n int;
begin
  if to_regclass('public.trips') is not null then
    raise exception 'ABORTADO: public.trips ya existe (¿producción o staging ya inicializado?).';
  end if;
  if to_regclass('public.driver_vehicles') is null then
    raise exception 'ABORTADO: falta public.driver_vehicles; este no parece el proyecto whatxia-driver-v1.';
  end if;
  if to_regnamespace('${LEGACY_SCHEMA}') is not null or to_regnamespace('staging_meta') is not null then
    raise exception 'ABORTADO: ya existen los esquemas ${LEGACY_SCHEMA}/staging_meta.';
  end if;
  select count(*) into n from pg_tables
   where schemaname = 'public' and tablename not in (${sqlList(LEGACY)});
  if n > 0 then raise exception 'ABORTADO: public tiene % tablas no previstas.', n; end if;
  select count(*) into n from pg_views where schemaname = 'public';
  if n > 0 then raise exception 'ABORTADO: public tiene % vistas no previstas.', n; end if;
${legacyCountChecks}
end ${D};

-- 1. Conservar las estructuras heredadas (sin borrar) ------------------------
-- Motivo: el bootstrap crea public.drivers con otra forma; "create table if not exists"
-- se saltaría en silencio y dejaría un esquema incompatible con el backend.
create schema ${LEGACY_SCHEMA};
comment on schema ${LEGACY_SCHEMA} is
  'Tablas del primer prototipo de whatxia-driver-v1 (0 filas), apartadas al convertir el proyecto en staging de WhatXia.';
${LEGACY.map((t) => `alter table if exists public.${t} set schema ${LEGACY_SCHEMA};`).join("\n")}
revoke all on schema ${LEGACY_SCHEMA} from anon, authenticated;

-- 2. Esquema de WhatXia (${files} migraciones, mismo orden que bootstrap.sql) -----
${bootstrap}

-- 3. Endurecimiento de staging: RLS en todas las tablas de public -----------
-- Las migraciones dejan 22 tablas sin RLS (drivers, trips, driver_auth_sessions…).
-- El backend usa service_role (no afectado). Sin políticas = sin acceso con la anon key.
do ${D}
declare r record;
begin
  for r in select tablename from pg_tables where schemaname = 'public' and not rowsecurity loop
    execute format('alter table public.%I enable row level security', r.tablename);
  end loop;
end ${D};

-- 4. Marca de staging ---------------------------------------------------------
create schema staging_meta;
revoke all on schema staging_meta from anon, authenticated;
create table staging_meta.bootstrap_runs (
  id bigint generated always as identity primary key,
  applied_at timestamptz not null default now(),
  environment text not null default 'staging' check (environment = 'staging'),
  source_commit text not null,
  migrations integer not null,
  legacy_schema text not null
);
insert into staging_meta.bootstrap_runs (source_commit, migrations, legacy_schema)
values ('${commit}', ${files}, '${LEGACY_SCHEMA}');

-- 5. Validaciones (si una falla, se revierte TODO) ----------------------------
do ${D}
declare n int; missing text;
begin
  select string_agg(t, ', ') into missing
    from unnest(array[${sqlList(EXPECTED_TABLES)}]) as t
   where to_regclass('public.' || t) is null;
  if missing is not null then raise exception 'VALIDACIÓN: faltan tablas: %', missing; end if;

  select count(*) into n from pg_tables where schemaname = 'public';
  if n <> ${EXPECTED_TABLES.length} then raise exception 'VALIDACIÓN: public tiene % tablas (esperadas ${EXPECTED_TABLES.length}).', n; end if;

${columnChecks}

  select count(*) into n from pg_tables where schemaname = 'public' and not rowsecurity;
  if n > 0 then raise exception 'VALIDACIÓN: % tablas de public sin RLS.', n; end if;

  select count(*) into n from pg_tables where schemaname = '${LEGACY_SCHEMA}';
  if n <> ${LEGACY.length} then raise exception 'VALIDACIÓN: ${LEGACY_SCHEMA} tiene % tablas (esperadas ${LEGACY.length}).', n; end if;

  select count(*) into n from public.cities where active;
  if n < 2 then raise exception 'VALIDACIÓN: % ciudades activas (esperadas ≥ 2: Ibagué y Pasto).', n; end if;
  if not exists (select 1 from public.fare_rules f join public.cities c on c.id = f.city_id
                  where c.slug = 'ibague' and f.active) then
    raise exception 'VALIDACIÓN: falta la tarifa activa de Ibagué.';
  end if;
  select count(*) into n from public.drivers where phone like '5730000000%' and password_hash like 'scrypt$%';
  if n <> 2 then raise exception 'VALIDACIÓN: % conductores de prueba (esperados 2).', n; end if;
  select count(*) into n from public.drivers where phone not like '5730000000%';
  if n > 0 then raise exception 'VALIDACIÓN: hay % conductores que no son de prueba.', n; end if;
  select count(*) into n from public.passengers where phone not like '5730000000%';
  if n > 0 then raise exception 'VALIDACIÓN: hay % pasajeros que no son de prueba.', n; end if;

  raise notice 'Staging inicializado: % tablas, RLS en todas, heredadas en ${LEGACY_SCHEMA}.', ${EXPECTED_TABLES.length};
end ${D};

commit;

-- Después del commit (opcional, solo lectura):
--   select * from staging_meta.bootstrap_runs;
--   select tablename, rowsecurity from pg_tables where schemaname in ('public', '${LEGACY_SCHEMA}') order by 1;
`,
);

// ---------------------------------------------------------------- rollback
fs.writeFileSync(
  path.join(outDir, "90_rollback_staging.sql"),
  `-- =====================================================================
-- WhatXia — ROLLBACK de 10_init_staging.sql en whatxia-driver-v1
-- Borra TODO lo que creó la inicialización (incluidos datos de prueba) y devuelve
-- las tablas heredadas a public con sus políticas y triggers. Una transacción.
-- Requiere autorización: es destructivo para los datos de staging.
-- =====================================================================

begin;

do ${D}
begin
  if to_regclass('staging_meta.bootstrap_runs') is null then
    raise exception 'ABORTADO: no hay marca staging_meta; este proyecto no fue inicializado por 10_init_staging.sql.';
  end if;
  if to_regnamespace('${LEGACY_SCHEMA}') is null then
    raise exception 'ABORTADO: falta el esquema ${LEGACY_SCHEMA} con las tablas heredadas.';
  end if;
end ${D};

-- Tablas y función creadas por el bootstrap
${EXPECTED_TABLES.map((t) => `drop table if exists public.${t} cascade;`).join("\n")}
${CREATED_FUNCTIONS.map((f) => `drop function if exists ${f};`).join("\n")}

-- Bucket del CMS: solo si está vacío (si tiene archivos, vaciarlo desde Storage antes)
${CREATED_BUCKETS.map(
  (b) => `delete from storage.buckets b where b.id = '${b}'
   and not exists (select 1 from storage.objects o where o.bucket_id = b.id);`,
).join("\n")}

drop schema staging_meta cascade;

-- Devolver las tablas heredadas
${LEGACY.map((t) => `alter table ${LEGACY_SCHEMA}.${t} set schema public;`).join("\n")}
drop schema ${LEGACY_SCHEMA};

do ${D}
declare n int;
begin
  select count(*) into n from pg_tables where schemaname = 'public';
  if n <> ${LEGACY.length} then raise exception 'VALIDACIÓN ROLLBACK: public tiene % tablas (esperadas ${LEGACY.length}).', n; end if;
end ${D};

commit;
`,
);

console.log(`Generado en ${path.relative(root, outDir)} (${files} migraciones, commit ${commit}).`);
