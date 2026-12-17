/**
 * Simula al pasajero en STAGING (sin WhatsApp):
 *   node scripts/staging/test-trip.mjs create [lat lng]   crea un viaje SEARCHING en Ibagué
 *   node scripts/staging/test-trip.mjs cancel <tripId>    el pasajero cancela
 *   node scripts/staging/test-trip.mjs show <tripId>      estado actual
 * Se niega a ejecutarse si la URL apunta a producción (ver guard.mjs).
 */
import { loadStagingEnv, rest } from "./guard.mjs";

const env = loadStagingEnv();
const [command, a, b] = process.argv.slice(2);
const PASSENGER = { id: "5ac0ffee-0000-4000-8000-0000000000a1", phone: "573000000099" };

if (command === "create") {
  const [city] = await rest(env, "GET", "cities?slug=eq.ibague&select=id");
  const pickup = { lat: a ? Number(a) : 4.4447, lng: b ? Number(b) : -75.2424 };
  const [trip] = await rest(env, "POST", "trips", {
    passenger_id: PASSENGER.id,
    passenger_phone: PASSENGER.phone,
    pickup_neighborhood: "Prueba staging",
    pickup_label: "Cra. 5 #60-12 (prueba)",
    pickup_lat: pickup.lat,
    pickup_lng: pickup.lng,
    dropoff_label: "C.C. Multicentro (prueba)",
    dropoff_lat: 4.4466,
    dropoff_lng: -75.2016,
    distance_meters: 5155,
    duration_seconds: 831,
    quoted_fare: 12500,
    currency: "COP",
    city_id: city.id,
    status: "SEARCHING",
  });
  console.log("Viaje creado:", trip.id);
} else if (command === "cancel" && a) {
  const rows = await rest(
    env,
    "PATCH",
    `trips?id=eq.${a}&status=in.(SEARCHING,ASSIGNED,ETA_INFORMED,DRIVER_ARRIVED)`,
    { status: "CANCELLED" },
  );
  console.log(rows.length ? "Cancelado." : "No se canceló (ya en viaje o terminado).");
} else if (command === "show" && a) {
  const [trip] = await rest(
    env,
    "GET",
    `trips?id=eq.${a}&select=id,status,driver_id,quoted_fare,final_fare,started_at,finished_at`,
  );
  console.log(trip ?? "No existe.");
} else {
  console.log("Uso: create [lat lng] | cancel <tripId> | show <tripId>");
  process.exit(1);
}
