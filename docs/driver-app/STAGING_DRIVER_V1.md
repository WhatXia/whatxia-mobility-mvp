# Staging sobre el proyecto Supabase `whatxia-driver-v1`: compatibilidad y plan

Fecha: 2026-12-16. Estado: **preparado, sin ejecutar**. Hace falta autorización para aplicar cualquier SQL.

## 1. Conclusión

Reutilizar `whatxia-driver-v1` como staging es **viable con un solo script**, con una condición: antes de crear el esquema de WhatXia hay que apartar las tres tablas heredadas, que hoy tienen 0 filas, al esquema `legacy_v1`. No se borran; conservan sus políticas, triggers, índices y restricciones, y el rollback las devuelve tal cual.

Sin ese paso el resultado sería un esquema roto en silencio. La migración `001` usa `create table if not exists public.drivers`, así que se saltaría y dejaría la tabla `drivers` del prototipo, que tiene otras columnas. Las migraciones siguientes (`004`, `030`, `031`, `051`…) fallarían o quedarían a medias.

Ninguna app apunta a este proyecto. La app v1 y el prototipo `whatxia-driver` usan producción (`vquu…`) según sus `.env.local`, y ningún repositorio define sus tablas, funciones ni migraciones. Reutilizarlo no afecta a ningún usuario.

## 2. Auditoría de las migraciones 051 y 052

| | 051 `driver_app_auth` | 052 `driver_app_offers_pickup_code` |
|---|---|---|
| Cambios | 2 columnas en `driver_auth_sessions`; tabla `driver_app_auth_events` con 2 índices y RLS sin políticas | 2 columnas en `trip_driver_exclusions`; 3 en `trips` |
| Tipo | Aditivo: columnas nulas y tabla nueva | Aditivo: columnas nulas o `default 0` |
| Idempotente | Sí: `add column if not exists`, `create table/index if not exists`; `enable rls` y `comment` se pueden repetir | Sí: `add column if not exists`; `comment` se puede repetir |
| Depende de | `drivers` (001), `driver_auth_sessions` (032) | `trips` (002), `trip_driver_exclusions` (012) |
| ¿Se pueden aplicar solas en `whatxia-driver-v1`? | **No**: esas tablas no existen allí | **No**: idem |
| Efecto en producción | Ninguno hasta aplicarlas; el backend las tolera ausentes (`select *`, reintento sin `reason`/`source`) | Igual |

Las dos necesitan el esquema completo debajo. Por eso el script incluye el conjunto completo (65 migraciones, sin 047/048) y no solo 051 y 052.

## 3. Comparación con el proyecto heredado

| Objeto en `whatxia-driver-v1` | Qué espera WhatXia | Conflicto | Resolución |
|---|---|---|---|
| `public.drivers` (0 filas, forma del prototipo) | `public.drivers` con ~40 columnas (teléfono, cédula, `password_hash`, documentos, ubicación…) | **Sí, de nombre** | Se mueve a `legacy_v1.drivers` |
| `public.driver_documents` (0 filas) | WhatXia no tiene esta tabla; los documentos están como columnas de `drivers` | No, de nombre; sí de dominio | Se mueve a `legacy_v1`, porque una tabla de documentos que no usa nadie confundiría en staging |
| `public.driver_vehicles` (0 filas) | No existe; el vehículo está en columnas de `drivers` | Idem | Se mueve a `legacy_v1` |
| 6 políticas RLS | 26 políticas propias, todas con `drop policy if exists` previo y sobre otras tablas | No | Se mueven con sus tablas |
| 3 triggers `BEFORE UPDATE` → `set_updated_at` | El bootstrap no crea triggers | No | Se mueven con sus tablas y siguen funcionando (probado) |
| `public.set_updated_at()` | El bootstrap no define una función con ese nombre | No | Se queda en `public` |
| `public.rls_auto_enable()` (SECURITY DEFINER) | Producción también la tiene, sin estar en ningún repo | No | Se queda. Si es el *event trigger* de Supabase «activar RLS automáticamente», activará RLS en cada tabla nueva, lo mismo que hace el paso 3 del script. Se simuló con el event trigger activo y funciona. |
| Extensiones | Ninguna: solo `gen_random_uuid()`, nativa | No | — |
| Tipos, vistas o secuencias en `public` | El bootstrap no crea tipos ni vistas | No | La consulta previa lo confirma |
| `storage` | Bucket `bot-cms-media` (`on conflict do nothing`) | No | Se crea; el rollback lo quita si está vacío |
| Esquemas `auth`, `storage` y roles `anon`/`authenticated`/`service_role` | Los usa el panel | No | Existen en todo proyecto Supabase |

**Pendiente de confirmar con la consulta previa:** las columnas exactas de las tablas heredadas, y si hay tipos o funciones heredadas que referencien `public.drivers` por nombre. Si alguna función hiciera `select … from public.drivers` en su cuerpo, después del cambio leería la tabla nueva de WhatXia. Con solo `set_updated_at` y `rls_auto_enable` no ocurre, pero conviene verificarlo.

## 4. Idempotencia del conjunto (67 migraciones)

Auditoría automática del SQL más una ejecución real sobre Postgres:

- **Tablas, índices y columnas:** todo usa `if not exists`.
- **Restricciones:** las 13 están protegidas, 8 con `drop constraint if exists` y 5 con `if not exists` sobre `pg_constraint`.
- **Políticas:** las 26 van precedidas de `drop policy if exists`.
- **Funciones:** solo `create or replace`.
- **Triggers, tipos, vistas, extensiones:** no hay.
- **No idempotentes:**
  - 7 `insert` sin `on conflict`: datos de CMS y programas en 042 y en el panel 008, 010 y 011. Repetidos, duplicarían filas.
  - Un `drop column` en `026`, protegido con `if exists`.

**Conclusión:** el conjunto **no** es idempotente para re-ejecutarse completo. Por eso el script se niega a correr si `public.trips` ya existe y va todo en una sola transacción: o se aplica completo, o no se aplica nada. Para repetirlo hay que ejecutar antes el rollback.

**Sentencias que no pueden ir en una transacción** (`create index concurrently`, `alter type … add value`, `vacuum`): no hay ninguna. Los `begin;`/`commit;` propios de algunas migraciones se retiran para que no cierren la transacción global.

**Datos:** no se copia nada de producción. Lo que se inserta es:
- catálogos de las migraciones: 7 ciudades, la tarifa de Ibagué, 58 festivos y 279 mensajes del CMS;
- la semilla ficticia: 2 conductores y 1 pasajero con teléfonos `5730000000xx`; la contraseña es aleatoria y solo se guarda su hash.

No hay correos ni teléfonos reales.

## 5. Hallazgo de seguridad: RLS

Las migraciones dejan **22 tablas sin RLS**, entre ellas `drivers` (con `password_hash`), `driver_auth_sessions` (hash de tokens), `passengers`, `trips` y `conversation_sessions`. Con la anon key, que es pública, PostgREST las expondría.

- **En staging:** el paso 3 del script activa RLS en todas las tablas de `public`, sin políticas. El backend usa `service_role` y no se ve afectado. El panel de operaciones, si leyera esas tablas con un usuario `authenticated`, no podría hacerlo en staging; no forma parte de esta prueba.
- **En producción:** no lo toqué. Conviene revisar si el event trigger `rls_auto_enable` ya las protegió, o si fueron creadas antes de activarlo. Es una consulta de solo lectura: `select tablename, rowsecurity from pg_tables where schemaname = 'public'`.

## 6. El script único

Se genera con `node scripts/staging/build-init-driver-v1.mjs`. La salida queda en `supabase/staging/driver-v1/`, ignorada por Git porque contiene la semilla de prueba.

| Archivo | Qué hace |
|---|---|
| `00_preflight_readonly.sql` | Solo lectura. Inventario de tablas, filas, columnas, restricciones, políticas, triggers, funciones, event triggers, tipos, vistas, extensiones y buckets. |
| `10_init_staging.sql` | Inicialización completa en **una transacción** (~7.500 líneas, 250 KB) |
| `90_rollback_staging.sql` | Deshace la inicialización, también en una transacción |

Fases de `10_init_staging.sql`:

0. **Comprobaciones previas.** Aborta sin cambiar nada si:
   - existe `public.trips` (producción o staging ya inicializado);
   - falta `public.driver_vehicles` (no es este proyecto);
   - `public` tiene tablas o vistas no previstas;
   - alguna tabla heredada tiene filas;
   - ya existen `legacy_v1` o `staging_meta`.
1. Crea `legacy_v1`, mueve las 3 tablas heredadas y quita el acceso de `anon`/`authenticated` a ese esquema.
2. Aplica las 67 migraciones en el orden validado.
3. Activa RLS en todas las tablas de `public`.
4. Crea la marca `staging_meta.bootstrap_runs` (commit de origen, número de migraciones, `environment = 'staging'`).
5. **Validaciones.** Si alguna falla, se revierte todo:
   - las 45 tablas esperadas, ni una más;
   - 33 columnas críticas de la app de conductor, incluidas las de 051 y 052;
   - 0 tablas sin RLS;
   - las 3 tablas en `legacy_v1`;
   - ≥ 7 ciudades activas y la tarifa activa de Ibagué;
   - exactamente 2 conductores de prueba con hash `scrypt`;
   - ningún conductor ni pasajero que no sea de prueba.

### Rollback

- **Durante la ejecución:** automático. Cualquier error o validación fallida revierte la transacción completa.
- **Después del commit:** `90_rollback_staging.sql`. Es destructivo para los datos de staging y requiere autorización. Hace esto:
  1. comprueba la marca `staging_meta`;
  2. borra las 45 tablas y la función `deactivate_launch_program`;
  3. quita el bucket `bot-cms-media` si está vacío; si tiene archivos, hay que vaciarlo antes desde Storage;
  4. borra `staging_meta`;
  5. devuelve las 3 tablas a `public` y borra `legacy_v1`;
  6. valida que `public` vuelva a tener solo las 3 tablas.

### Probado en simulación

Lo probé sobre Postgres embebido (PGlite) con una réplica del proyecto: las 3 tablas, 6 políticas, 3 triggers, `set_updated_at`, `rls_auto_enable` con su event trigger y los esquemas de Supabase.

| Prueba | Resultado |
|---|---|
| Consulta previa | ✔ |
| Inicialización | ✔ 45 tablas, 0 sin RLS; `legacy_v1` con 3 tablas, 6 políticas y 3 triggers |
| Re-ejecución | ✔ se niega: «public.trips ya existe» |
| Rollback | ✔ `public` vuelve a sus 3 tablas, 6 políticas y 3 triggers; `set_updated_at` sigue funcionando; sin esquemas ni bucket sobrantes |
| Inicializar de nuevo tras el rollback | ✔ |
| Tabla heredada con 1 fila | ✔ se niega sin tocar nada |

**Límite de la simulación:** no reproduce las columnas exactas del proyecto real ni Supabase en sí: pooler, `statement_timeout` del SQL Editor y permisos del rol `postgres`. Por eso el plan empieza con la consulta previa.

## 7. Plan de ejecución (cada paso, con autorización)

1. **Consulta previa (solo lectura).** Ejecutar `00_preflight_readonly.sql` en el SQL Editor de `whatxia-driver-v1` y compartir el resultado. Confirmar:
   - 3 tablas con 0 filas;
   - 6 políticas y 3 triggers;
   - las funciones y el event trigger;
   - que no hay tipos ni vistas;
   - que `trips` no existe.
2. **Regenerar** los scripts justo antes de aplicarlos (`build-init-driver-v1.mjs`), para que reflejen el último commit.
3. **Aplicar** `10_init_staging.sql` de una de estas dos formas:
   - pegarlo en el SQL Editor (~250 KB);
   - o, preferible, que yo lo ejecute con `STAGING_DB_URL` (Session pooler) desde `.env.staging.local`, ya que el SQL Editor puede cortar scripts largos.

   Las comprobaciones de `guard.mjs` impiden ejecutarlo contra producción. Duración estimada: menos de un minuto en Nano.
4. **Verificar:**
   - `select * from staging_meta.bootstrap_runs`;
   - en Table Editor, que `public` tenga 45 tablas y `legacy_v1` 3;
   - que Authentication → Policies no muestre tablas sin RLS.
5. **Siguiente fase, con autorización aparte:**
   - cargar la URL, la anon key y la service role de `whatxia-driver-v1` en `.env.staging.local`;
   - desplegar el Preview (`deploy-preview.mjs`);
   - ejecutar la prueba de humo (`verify-staging.mjs`);
   - compilar la APK.
6. **Si algo sale mal después del commit:** ejecutar `90_rollback_staging.sql`, con autorización, y volver al paso 1.

## 8. Ejecución (autorizada el 2026-12-16)

Con las credenciales en `.env.staging.local`, un solo comando:

```powershell
node scripts/staging/up.mjs --apk
```

El comando hace, en orden:
1. preflight de solo lectura (aborta si algo no cuadra);
2. inicialización en una transacción;
3. Vercel Preview;
4. prueba de humo;
5. verificación de la URL y pruebas de la app;
6. compilación de la APK en EAS.

Se detiene en el primer fallo. Si la base ya está inicializada, ese paso se omite.

`scripts/staging/apply-driver-v1.mjs --preflight-only` hace solo la consulta previa.

El ejecutor se probó por el protocolo real de Postgres (`pg`) contra la réplica simulada:
- preflight superado;
- inicialización en 0,6 s: 45 tablas, 0 sin RLS, 3 heredadas y 2 conductores de prueba;
- una segunda ejecución se niega.

## 9. Notas

- **Migraciones 047 y 048: excluidas.** Solo insertan ciudades de Nariño (Tangua, Nariño, Chachagüí, Buesaco y El Tablón) y no cambian el esquema. No son indispensables: staging trabaja en Ibagué, con Pasto también activa. Quedan 65 migraciones.
- `scripts/staging/apply-bootstrap.mjs` se niega a correr sobre este proyecto y remite a este documento: estaba pensado para un proyecto vacío.
