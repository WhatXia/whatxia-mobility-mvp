# Staging de WhatXia Driver

Staging es un entorno separado de producción. Usa:
- un proyecto Supabase **nuevo**;
- un despliegue **Vercel Preview** de la rama `feature/driver-app-backend`.

Nada de esta guía toca producción.

## 0. Ruta automática (recomendada)

1. Crea un proyecto Supabase nuevo (`whatxia-staging`) y un token de Vercel con vencimiento corto.
2. Copia `.env.staging.example` a `.env.staging.local`, que está ignorado por Git, y rellénalo. Los valores no salen de tu equipo salvo hacia Supabase y Vercel de staging.
3. Ejecuta los scripts en este orden. Cada uno se niega a correr si detecta una URL, una llave o una base de producción.

```powershell
node scripts/staging/apply-bootstrap.mjs
```
```powershell
node scripts/staging/deploy-preview.mjs
```
```powershell
node scripts/staging/verify-staging.mjs
```

Qué hace cada uno:
- `apply-bootstrap.mjs` crea el esquema y los datos de prueba en una sola transacción.
- `deploy-preview.mjs` usa un proyecto Vercel **aparte**, `whatxia-mobility-staging`, que no hereda variables de producción. Solo carga variables de Preview, sube el último commit y fija el alias `whatxia-driver-staging.vercel.app`.
- `verify-staging.mjs` hace una prueba de humo: confirma que el backend se declara staging y recorre un servicio completo.

Después, en `whatxia-driver-v1`:
- `node scripts/prepare-staging-apk.mjs` verifica la URL y corre las pruebas de la app;
- `eas build --profile staging --platform android` compila la APK.

Las secciones siguientes explican lo mismo paso a paso, por si se prefiere hacerlo a mano.

## 1. Crear la base de staging

1. Crea un proyecto Supabase nuevo, por ejemplo `whatxia-staging`, en la misma región que producción.
2. Genera el SQL en este repositorio. Los repos hermanos deben estar en la misma carpeta (`Desktop\`).
   ```powershell
   node scripts/staging/build-seed.mjs
   ```
   ```powershell
   node scripts/staging/build-bootstrap.mjs
   ```
3. En el proyecto **de staging**, abre SQL Editor, pega `supabase/staging/bootstrap.sql` y pulsa Run.

### Qué contiene `bootstrap.sql`

Contiene 67 archivos, en este orden:

| Orden | Origen | Qué aporta |
|---|---|---|
| 1 | `whatxia-mobility-mvp` 001–048 | Bot, viajes, tarifas, ciudades, festivos |
| 2 | `whatxia-operations-panel` 001–012 | Panel, roles, CMS del bot (`bot_messages`) |
| 3 | `whatxia-mobility-mvp` 049–052 | Ajustes de CMS, autenticación de la app, rechazos y código de seguridad |
| 4 | `whatxia-driver` 001 | Columnas de última ubicación del conductor |
| 5 | `supabase/staging/900_staging_extras.sql` | Columnas que producción tiene pero ninguna migración crea (`expo_push_token`, `auth_user_id`) |
| 6 | `supabase/staging/950_staging_seed.sql` | Dos conductores y un pasajero de prueba en Ibagué |

### Cómo se validó

El SQL se aplicó completo (67/67) sobre Postgres embebido (PGlite), con un preludio que imita Supabase: los roles `anon`/`authenticated`/`service_role` y los esquemas `auth` y `storage`.

El esquema resultante tiene las 44 tablas del inventario de producción, con todas sus columnas, más `driver_app_auth_events`, que es nueva. También trae las 7 ciudades, la tarifa de Ibagué, 58 festivos y 279 mensajes del CMS.

Las 8 RPC que existen en producción pero no están en ningún repo no se recrean, porque la app v2 no las usa.

### Cuentas de prueba

- `supabase/staging/staging-credentials.local.json` guarda los documentos y la contraseña aleatoria de los conductores de prueba (`9000000001`, `9000000002`).
- Los teléfonos `5730000000xx` no son reales.
- Ese archivo, la semilla y `bootstrap.sql` están en `.gitignore`.

## 2. Vercel Preview

En Vercel, en Settings → Environment Variables, añade estas variables con el ámbito **Preview** y limitadas a la rama `feature/driver-app-backend`, para que no afecten a Production:

| Variable | Valor en staging | Por qué |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | URL del proyecto de staging | |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon key de staging | |
| `SUPABASE_SERVICE_ROLE_KEY` | service role de staging | Solo servidor; nunca en la app |
| `WHATXIA_ENV` | `staging` | La app muestra la franja STAGING |
| `WHATSAPP_DRY_RUN` | `on` | No se envía ningún WhatsApp real; los mensajes al pasajero quedan en los logs con `[whatsapp:dry-run]` |
| `DRIVER_OFFERS_WHATSAPP` | `off` | Las ofertas llegan solo por la app |
| `TRIP_PICKUP_CODE` | `off` (o `on` para probarlo) | Código de seguridad, apagado por decisión |
| `GOOGLE_MAPS_API_KEY` | llave de servidor (puede ser la misma de prod, restringida por API) | Rutas y tarifa real; sin ella se usa una línea recta |
| `CRON_SECRET` | valor nuevo, distinto al de prod | |

No configures en Preview `WHATSAPP_TOKEN`, `WHATSAPP_APP_SECRET`, `OPENAI_API_KEY` ni `OWNTRACKS_*`: staging no los necesita.

Vercel no ejecuta los cron en Preview. Por eso los vencimientos automáticos (búsqueda sin conductor, cierres) no corren solos. Para probarlos, llama al endpoint del cron a mano con `CRON_SECRET`.

## 3. Simular al pasajero

En staging no hay número de WhatsApp conectado. El pasajero se simula con un script. Primero crea `.env.staging.local`, que está ignorado por Git:

```
STAGING_SUPABASE_URL=https://<ref-staging>.supabase.co
STAGING_SUPABASE_SERVICE_ROLE_KEY=<service role de staging>
```

El script se niega a correr si esa URL coincide con la de `.env.local`, que es la de producción.

```powershell
node scripts/staging/test-trip.mjs create
```
```powershell
node scripts/staging/test-trip.mjs show <tripId>
```
```powershell
node scripts/staging/test-trip.mjs cancel <tripId>
```

`create` crea un viaje `SEARCHING` en Ibagué. Para ponerlo cerca del teléfono de prueba, pásale coordenadas: `create 4.44 -75.24`.

## 4. APK de staging

Ver `whatxia-driver-v1/docs/WHATXIA_DRIVER.md`, sección «APK de staging». En resumen:
- usa el perfil EAS `staging`;
- `EXPO_PUBLIC_MOBILITY_API_URL` = URL de Vercel Preview;
- `EXPO_PUBLIC_APP_ENV=staging`.

## 5. Hacia producción (solo con autorización)

1. Aplicar en producción las migraciones `051` y `052`. Ambas son aditivas: solo añaden columnas y tablas.
2. Desplegar el backend. Sin `WHATXIA_ENV`, `WHATSAPP_DRY_RUN` ni `TRIP_PICKUP_CODE`, producción se comporta como hoy.
3. Publicar la app con el perfil `production`.

La app v1 publicada sigue funcionando: la activación por cédula y teléfono no cambió.
