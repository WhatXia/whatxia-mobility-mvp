/**
 * Prueba de humo contra el staging DESPLEGADO (antes de compilar la APK).
 *
 *   node scripts/staging/verify-staging.mjs [url]
 *
 * Comprueba que la URL es staging (WHATXIA_ENV) y recorre un servicio completo
 * con el conductor de prueba 2: crea viaje → ubicación → oferta → aceptar →
 * llegué → iniciar → finalizar. Termina con el conductor desconectado.
 */
import fs from "node:fs";
import path from "node:path";
import { loadStagingEnv, rest, root } from "./guard.mjs";

const env = loadStagingEnv();
const deployFile = path.join(root, "supabase", "staging", "staging-deploy.local.json");
const credsFile = path.join(root, "supabase", "staging", "staging-credentials.local.json");
const base = (process.argv[2] ?? JSON.parse(fs.readFileSync(deployFile, "utf8")).stagingUrl).replace(/\/+$/, "");
const creds = JSON.parse(fs.readFileSync(credsFile, "utf8"));
const driver = creds.drivers[1];

let failures = 0;
function check(label, ok, detail = "") {
  console.log(`${ok ? "✔" : "✖"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures += 1;
  return ok;
}

async function call(method, p, token, body) {
  const res = await fetch(`${base}${p}`, {
    method,
    headers: {
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

console.log(`Staging: ${base}`);
const anon = await call("GET", "/api/driver/me");
if (!check("API pública sin protección de Vercel (401 JSON sin token)", anon.status === 401 && anon.json, `HTTP ${anon.status}`)) {
  process.exit(1);
}

const login = await call("POST", "/api/driver/auth/login", null, { document_id: driver.document_id, password: creds.password });
if (!check("login del conductor de prueba", login.status === 200, `HTTP ${login.status} ${login.json?.reason ?? ""}`)) process.exit(1);
const token = login.json.token;

const me = await call("GET", "/api/driver/me", token);
if (!check("el backend declara WHATXIA_ENV=staging", me.json?.environment === "staging", String(me.json?.environment))) {
  process.exit(1);
}
check("código de seguridad apagado", me.json?.features?.pickup_code === false);
check("sin viaje activo previo", me.json?.active_trip == null);

const here = { lat: 4.4447, lng: -75.2424 };
check("conectarse", (await call("POST", "/api/driver/availability", token, { available: true })).status === 200);
check("enviar ubicación", (await call("POST", "/api/driver/location", token, { ...here, accuracy_m: 5 })).json?.stored === true);

const [city] = await rest(env, "GET", "cities?slug=eq.ibague&select=id");
const [trip] = await rest(env, "POST", "trips", {
  passenger_id: creds.passenger.id,
  passenger_phone: creds.passenger.phone,
  pickup_neighborhood: "Prueba de humo",
  pickup_label: "Prueba de humo (staging)",
  pickup_lat: here.lat + 0.002,
  pickup_lng: here.lng,
  dropoff_label: "Destino de prueba",
  dropoff_lat: 4.4466,
  dropoff_lng: -75.2016,
  distance_meters: 5155,
  duration_seconds: 831,
  quoted_fare: 12500,
  currency: "COP",
  city_id: city.id,
  status: "SEARCHING",
});
const offers = await call("GET", "/api/driver/services", token);
check("la oferta llega al conductor", (offers.json?.services ?? []).some((s) => s.trip_id === trip.id));

const t = (a) => `/api/driver/services/${trip.id}/${a}`;
check("aceptar", (await call("POST", t("accept"), token)).status === 200);
const route = await call("GET", `${t("route")}?lat=${here.lat}&lng=${here.lng}`, token);
if (route.status === 502 && !env.STAGING_GOOGLE_MAPS_API_KEY) {
  console.log("⚠ ruta hacia el pasajero — sin llave de Google en staging: la app dibuja línea recta");
} else {
  check("ruta hacia el pasajero", route.status === 200, `${route.json?.points?.length ?? 0} puntos`);
}
check("llegué", (await call("POST", t("arrived"), token)).status === 200);
check("iniciar", (await call("POST", t("start"), token)).status === 200);
const fin = await call("POST", t("finish"), token);
check("finalizar con tarifa", fin.status === 200 && typeof fin.json?.final_fare === "number", `${fin.json?.final_fare} ${fin.json?.currency}`);
const [after] = await rest(env, "GET", `trips?id=eq.${trip.id}&select=status`);
check("viaje COMPLETED en la base de staging", after?.status === "COMPLETED");

await call("POST", "/api/driver/availability", token, { available: false });
await call("POST", "/api/driver/auth/logout", token);

console.log(failures ? `\n${failures} comprobaciones fallaron.` : "\nStaging listo para la APK.");
process.exit(failures ? 1 : 0);
