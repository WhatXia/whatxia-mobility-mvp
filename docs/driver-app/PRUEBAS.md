# Pruebas de WhatXia Driver

## 1. Automatizadas: no necesitan staging

### Backend (`whatxia-mobility-mvp`)

Corren sobre una red simulada (PostgREST, WhatsApp y Google falsos). No tocan ninguna base real.

```powershell
npm run test:driver-app
```
```powershell
npm run test:whatsapp
```

`test:driver-app` tiene 36 pruebas. `test:whatsapp` tiene 43 y verifica que el bot sigue igual.

| Área | Archivo | Qué comprueba |
|---|---|---|
| Ciclo completo | `api-cycle.test.ts` | Recorre login → ubicación → oferta → aceptar → llegué → iniciar → finalizar → ganancias e historial a través de las rutas HTTP reales. No se puede saltar etapas (409). El conductor queda disponible al terminar. |
| Recuperación de sesión | `api-cycle.test.ts` | `/me` devuelve el viaje en curso al reabrir. Si el pasajero canceló, `/me` ya no lo trae, `/status` dice CANCELLED y las acciones dan 409. Tras logout el token da 401 y la sesión de WhatsApp se conserva. Sin token, o con un token inventado, da 401. |
| Seguridad | `api-cycle.test.ts`, `driver-app.test.ts` | El conductor B recibe 403 en llegué/iniciar/finalizar/estado/ruta del viaje de A. Un conductor con documentos bloqueados no ve ofertas ni se conecta. `/me` no expone `password_hash` ni el teléfono del pasajero. Hay bloqueo tras 5 intentos de login, tokens con vencimiento y cédula o teléfono enmascarados. |
| Concurrencia | `api-cycle.test.ts` | Si dos conductores aceptan a la vez, uno recibe 200 y el otro 409, y el perdedor sigue disponible (`tryAssignTrip` atómico). Si se pulsa FINALIZAR dos veces, la primera da 200 y la segunda 409. |
| Rechazos | `api-cycle.test.ts` | Se registra la exclusión con `reason` (rejected/timeout) y `source=driver_app`. La oferta desaparece solo para quien la rechazó, y ese conductor ya no puede aceptarla. Un motivo inválido da 400 y un viaje ya asignado da 409. |
| Código de seguridad | `api-cycle.test.ts` | **Flag apagado:** no se emite código ni mensaje y el inicio no lo pide. **Encendido:** el pasajero recibe el código por WhatsApp y no se guarda en claro. Sin código da 422 `CODE_REQUIRED`; un código incorrecto da 422 con los intentos restantes; tras 5 fallos da 423, aunque luego llegue el código correcto; el código correcto pasa a IN_PROGRESS. |
| Rutas | `api-cycle.test.ts` | Decodifica el polyline de referencia de Google. Calcula la ruta hacia la recogida con la distancia de Google. Al llegar a la recogida no hay ruta (409). Un origen inválido da 400. |
| Tarifas | `driver-app-finish.test.ts` | Al finalizar desde la app se liquida la tarifa con el mismo motor que el bot. Si el cálculo falla, el viaje sigue IN_PROGRESS y se responde 500, sin datos a medias. Se prueban recargos y la tarifa mínima. |
| Ganancias y periodos | `driver-app.test.ts` | Día, semana (desde el lunes) y mes en hora de Colombia. Usa el valor final y, si falta, el cotizado. |

### App (`whatxia-driver-v1`)

```powershell
npm run typecheck
```
```powershell
npm test
```

`npm test` corre 15 pruebas:

| Área | Qué comprueba |
|---|---|
| Fases y acciones | Hay una sola acción por estado, el estado del servidor manda y la navegación va primero al pasajero y luego al destino. |
| Ofertas | Se ordenan por cercanía. Vencen a los 30 s, no reaparecen y el vencimiento se informa una sola vez como `timeout`. |
| Entorno | Una APK de staging no opera contra un backend de producción. |
| Ruta | Se pide al cambiar de etapa y como máximo una vez por minuto; si el conductor está quieto no gasta llamadas. |
| Envío de ubicación | Respeta un intervalo mínimo de 5 s y envía siempre el punto más reciente. Sin red, conserva solo el último punto y un punto viejo no reemplaza a uno nuevo. Con 401 o sin token, descarta. Solo hay un envío a la vez entre primer y segundo plano. |

## 2. Manuales en el teléfono, con la APK de staging

Preparación:
- seguir `STAGING.md`;
- iniciar sesión con el conductor `9000000001`; la contraseña está en `supabase/staging/staging-credentials.local.json`;
- dejar a mano una terminal con `node scripts/staging/test-trip.mjs`.

Marca cada prueba con ✅ o ❌ y anota el modelo de teléfono y la versión de Android.

### A. Ciclo completo

1. Abre la app. Debe verse la franja **STAGING** junto al estado.
2. Pulsa ES MI VEHÍCULO y luego CONECTARME, y acepta el permiso de ubicación.
3. Ejecuta `create <lat> <lng>` con coordenadas cercanas al teléfono. En ≤3 s debe aparecer la oferta con distancia, ETA y valor.
4. Pulsa ACEPTAR. El mapa debe mostrar la ruta hacia el pasajero y NAVEGAR debe abrir Google Maps o Waze.
5. Pulsa LLEGUÉ, luego INICIAR VIAJE y luego FINALIZAR. Al final debe verse el valor cobrado.
6. Comprueba que Ganancias (hoy) y Historial muestran el viaje.
7. En los logs de Vercel deben aparecer los mensajes `[whatsapp:dry-run]` dirigidos al pasajero de prueba.

### B. Rechazo y vencimiento

1. Crea un viaje y pulsa RECHAZAR. Ese viaje no debe volver a aparecer, y en `trip_driver_exclusions` debe quedar `reason=rejected`.
2. Crea otro viaje y deja pasar 30 s sin tocarlo. Debe quedar `reason=timeout`.

### C. Recuperación de sesión y viaje activo

1. Con un viaje IN_PROGRESS, cierra la app desde Recientes y vuelve a abrirla. Debe volver al mismo viaje, en la misma etapa.
2. Activa el modo avión 1 minuto y luego desactívalo. Debe aparecer el aviso «Sin conexión» y luego resincronizar sin perder el viaje.
3. Durante ETA_INFORMED ejecuta `cancel <tripId>`. En ≤5 s debe aparecer el aviso «El pasajero canceló» y la app debe volver a «Buscando servicios».

### D. Concurrencia

Usa dos teléfonos, cada uno con un conductor de prueba. Crea un viaje y pulsa ACEPTAR en ambos a la vez. Uno debe quedarse con el viaje; el otro debe ver «Otro conductor tomó este servicio» y seguir conectado.

### E. Ubicación en segundo plano

1. Estando conectado, acepta «Permitir siempre» (desde el enlace de la pantalla o en Ajustes).
2. Bloquea la pantalla 5 minutos mientras caminas o te desplazas. Durante ese tiempo debe verse la notificación persistente de WhatXia (servicio en primer plano).
3. En `drivers.last_location_at` del conductor deben aparecer puntos cada ~5 s o cada ~5 m.
4. Pulsa TERMINAR JORNADA. La notificación debe desaparecer y no deben llegar más puntos.
5. Repite la prueba con el ahorro de batería activado. Algunos fabricantes (Xiaomi, Huawei, Samsung) cortan el servicio; anota el resultado.
6. Sin señal de GPS (por ejemplo en un sótano) debe aparecer el aviso «Sin señal GPS» tras ~30 s.

### F. Código de seguridad (solo con `TRIP_PICKUP_CODE=on`)

1. Acepta el viaje. El código aparece en los logs como `[whatsapp:dry-run]` con 4 dígitos.
2. Pulsa LLEGUÉ. Debe aparecer el cuadro del código en lugar de INICIAR.
3. Escribe un código incorrecto. Debe mostrar «Te quedan 4 intentos».
4. Escribe el código correcto. El viaje debe iniciar.

### G. Rutas y navegación real (requiere la llave de mapas)

1. El mapa debe mostrar las calles, no un fondo gris, y la ruta debe seguir las vías, no una línea recta.
2. Al iniciar el viaje, la ruta debe cambiar al destino.
3. NAVEGAR debe abrir la navegación paso a paso hacia el punto correcto, tanto a la recogida como al destino.

## 3. Lo que no cubren estas pruebas

- Las ofertas no llegan con la app en segundo plano (ver «Recepción de servicios» en `WHATXIA_DRIVER.md`).
- Los cron de vencimiento no corren en Vercel Preview.
- El flujo real del pasajero por WhatsApp no se prueba en staging: se simula con `test-trip.mjs`.
