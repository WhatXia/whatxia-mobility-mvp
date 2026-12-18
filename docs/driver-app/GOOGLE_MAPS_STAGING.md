# Google Maps en staging (WhatXia Driver + Panel de Pruebas)

Solo staging. No copiar llaves de producción. Ninguna llave va en el repositorio.

## Tres llaves, tres usos

Las tres llaves son distintas y cada una tiene su propia restricción. Créalas en un proyecto de Google Cloud de staging, con la facturación activa.

| Llave | Dónde se usa | APIs permitidas | Restricción de aplicación | Variable |
|---|---|---|---|---|
| **Servidor** | Backend (`estimateRoute()` → Routes API; Places para el bot) | Routes API (y Places API (New) si se prueba el bot) | Ninguna por referente; preferible por IP si se dispone de ella. Nunca va al navegador ni a la app | `GOOGLE_MAPS_API_KEY` (Vercel `whatxia-mobility-staging`, entorno Preview) |
| **Android** | Mapa nativo de la APK (`expo-maps` → Maps SDK for Android) | Maps SDK for Android | Apps de Android: paquete `com.whatxia.driver` + SHA-1 `A7:C9:8D:35:66:DE:21:11:C5:0B:C8:EC:FB:B5:55:C0:6E:47:A9:13` (credencial EAS actual) | `GOOGLE_MAPS_ANDROID_API_KEY` (variable de EAS, entorno `preview`) |
| **Navegador** | Mapa del panel `/ops/pruebas` | Maps JavaScript API | Sitios web: `http://localhost:3002/*` y `https://whatxia-driver-staging.vercel.app/*` | `GOOGLE_MAPS_BROWSER_API_KEY` (Vercel Preview) |

La llave de Android queda dentro de la APK, como en toda app con Google Maps. Lo que la protege es la restricción de paquete y SHA-1.

El panel solo entrega al navegador la llave de navegador. Si `GOOGLE_MAPS_BROWSER_API_KEY` coincide con `GOOGLE_MAPS_API_KEY`, se rechaza; esto lo hace `testPanelMapsBrowserKey()`. La llave del navegador nunca se entrega fuera de staging.

Conviene poner alertas de presupuesto y cuotas diarias bajas en las tres llaves.

## Configuración

### Backend de staging (Vercel, Preview)

```powershell
npx vercel env add GOOGLE_MAPS_API_KEY preview --scope what-xia-os
```

```powershell
npx vercel env add GOOGLE_MAPS_BROWSER_API_KEY preview --scope what-xia-os
```

Luego se vuelve a desplegar el Preview de staging, lo que requiere autorización.

### Panel local (puerto 3002)

Agrega estas dos líneas a `.env.staging.local`, que Git ignora:

```
STAGING_GOOGLE_MAPS_API_KEY=...
STAGING_GOOGLE_MAPS_BROWSER_API_KEY=...
```

Después reinicia el servidor local. `run-staging.mjs` las pasa como `GOOGLE_MAPS_API_KEY` y `GOOGLE_MAPS_BROWSER_API_KEY`.

### APK (EAS, entorno `preview`, que usa el perfil `staging`)

```powershell
npx eas-cli env:create --environment preview --name GOOGLE_MAPS_ANDROID_API_KEY --visibility sensitive
```

Con la variable presente, `app.config.ts` agrega `android.config.googleMaps.apiKey` y marca `googleMapsConfigured: true`; la app pasa entonces del mapa de respaldo al Google Maps nativo. Hace falta compilar una APK nueva. Las credenciales de firma no cambian.

## Comportamiento sin llaves (estado actual)

- **Backend:**
  - `estimateRoute()` lanza `GoogleMapsConfigError` sin hacer ninguna petición ni reintento.
  - El panel pide distancia y duración manuales, y el motor tarifario calcula igual.
  - `/api/driver/services/:id/route` responde 502 `ROUTE_UNAVAILABLE`, y la app dibuja una línea recta.
- **Panel:** muestra "Mapa no configurado" y deja usar los puntos predefinidos o las coordenadas manuales.
- **APK:** muestra la vista de respaldo con coordenadas y los botones de Google Maps y Waze, sin cerrarse.

## Consumo de Routes API

- **App:** una petición al cambiar de etapa, y después como máximo una cada 60 s, solo si el conductor se movió 150 m; si no, una cada 3 min (`routePolicy.ts`).
- **Panel:** una petición por cada "Calcular tarifa" o "Crear y enviar". Hacer clic en el mapa no consume Routes API.
- **Cobro:** `TRAFFIC_AWARE` se cobra en el nivel con tráfico de Compute Routes (Pro; antes "Advanced"). El reintento `TRAFFIC_UNAWARE` solo ocurre ante fallos 5xx o de red; no ante llave inválida, sin permiso o petición mal formada.
