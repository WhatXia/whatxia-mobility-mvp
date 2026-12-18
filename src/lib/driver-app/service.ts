/**
 * Casos de uso de la app del conductor que no son transiciones de viaje.
 * Las transiciones (aceptar, llegué, iniciar, finalizar) siguen en dispatch.ts.
 */

import { getSupabase } from "@/lib/supabase/client";
import { recordTripMeterPoint } from "@/lib/tariff/trip-fare";
import {
  markDriverAvailable,
  markDriverUnavailable,
  findDriverById,
  type DriverRow,
} from "@/lib/supabase/drivers";
import {
  findActiveTripForDriverId,
  listCompletedTripsForDriver,
} from "@/lib/trips";
import { isValidCoordinate } from "./geo";
import { periodRange, type EarningsPeriod } from "./periods";
import {
  driverAccess,
  toDriverTripView,
  tripEarningAmount,
  type DriverTripView,
} from "./views";

export type AvailabilityResult =
  | { ok: true; is_available: boolean }
  | {
      ok: false;
      httpStatus: 403 | 409;
      reason: "ACCESS_BLOCKED" | "ACTIVE_TRIP";
      access?: ReturnType<typeof driverAccess>;
    };

export async function setDriverAppAvailability(
  driver: DriverRow,
  available: boolean,
): Promise<AvailabilityResult> {
  if (available) {
    const access = driverAccess(driver);
    if (!access.can_go_online) {
      return { ok: false, httpStatus: 403, reason: "ACCESS_BLOCKED", access };
    }
    const active = await findActiveTripForDriverId(driver.id);
    if (active) {
      return { ok: false, httpStatus: 409, reason: "ACTIVE_TRIP" };
    }
    const changed = await markDriverAvailable(driver.id);
    if (!changed) {
      // markDriverAvailable filtra bloqueos en la misma sentencia; releer.
      const fresh = await findDriverById(driver.id);
      if (!fresh?.is_available) {
        return {
          ok: false,
          httpStatus: 403,
          reason: "ACCESS_BLOCKED",
          access: fresh ? driverAccess(fresh) : undefined,
        };
      }
    }
    return { ok: true, is_available: true };
  }

  await markDriverUnavailable(driver.id);
  return { ok: true, is_available: false };
}

export type LocationInput = {
  lat: unknown;
  lng: unknown;
  accuracy_m?: unknown;
  recorded_at?: unknown;
};

export type LocationResult =
  | { ok: true; stored: boolean }
  | { ok: false; httpStatus: 400; reason: "INVALID_LOCATION" };

/** Máximo desfase aceptado entre recorded_at del teléfono y el servidor. */
const MAX_CLOCK_SKEW_MS = 2 * 60_000;
const MAX_AGE_MS = 10 * 60_000;

export async function updateDriverAppLocation(
  driverId: string,
  input: LocationInput,
): Promise<LocationResult> {
  if (!isValidCoordinate(input.lat, input.lng)) {
    return { ok: false, httpStatus: 400, reason: "INVALID_LOCATION" };
  }
  const accuracy =
    typeof input.accuracy_m === "number" && Number.isFinite(input.accuracy_m)
      ? Math.max(0, input.accuracy_m)
      : null;

  const now = Date.now();
  let recordedAt = now;
  if (typeof input.recorded_at === "string") {
    const parsed = Date.parse(input.recorded_at);
    if (Number.isNaN(parsed)) {
      return { ok: false, httpStatus: 400, reason: "INVALID_LOCATION" };
    }
    recordedAt = Math.min(parsed, now + MAX_CLOCK_SKEW_MS);
    if (now - recordedAt > MAX_AGE_MS) {
      // Punto viejo (p. ej. cola tras perder señal): no pisa la posición actual.
      return { ok: true, stored: false };
    }
  }
  const recordedIso = new Date(recordedAt).toISOString();

  // Solo escribe si el punto es más reciente que el guardado (cola fuera de orden).
  const { data, error } = await getSupabase()
    .from("drivers")
    .update({
      last_lat: input.lat,
      last_lng: input.lng,
      last_accuracy_m: accuracy,
      last_location_at: recordedIso,
    })
    .eq("id", driverId)
    .or(`last_location_at.is.null,last_location_at.lt.${recordedIso}`)
    .select("id");

  if (error) {
    console.error("[driver-app] error al guardar ubicación:", error);
    throw error;
  }
  const stored = (data?.length ?? 0) > 0;
  if (stored) {
    // Taxímetro GPS del viaje en curso (si hay uno). No bloquea la respuesta
    // ante errores: recordTripMeterPoint nunca lanza.
    await recordTripMeterPoint(driverId, {
      lat: input.lat as number,
      lng: input.lng as number,
      at: recordedAt,
      accuracyM: accuracy,
    });
  }
  return { ok: true, stored };
}

export type EarningsSummary = {
  period: EarningsPeriod;
  from: string;
  to: string;
  currency: string;
  total: number;
  trips_count: number;
  /** Viajes sin final_fare que se contaron con la cotización. */
  estimated_count: number;
  trips: (DriverTripView & { amount: number; amount_source: "final" | "quoted" })[];
};

export async function getDriverEarnings(
  driverId: string,
  period: EarningsPeriod,
  now: Date = new Date(),
): Promise<EarningsSummary> {
  const { from, to } = periodRange(period, now);
  const trips = await listCompletedTripsForDriver(driverId, {
    fromIso: from.toISOString(),
    toIso: to.toISOString(),
  });

  const rows = trips.map((trip) => ({
    ...toDriverTripView(trip),
    amount: tripEarningAmount(trip),
    amount_source: (trip.finalFare != null ? "final" : "quoted") as "final" | "quoted",
  }));

  return {
    period,
    from: from.toISOString(),
    to: to.toISOString(),
    currency: "COP",
    total: rows.reduce((sum, row) => sum + row.amount, 0),
    trips_count: rows.length,
    estimated_count: rows.filter((row) => row.amount_source === "quoted").length,
    trips: rows,
  };
}

export async function getDriverTripHistory(
  driverId: string,
  options: { before?: string; limit?: number },
): Promise<DriverTripView[]> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
  const trips = await listCompletedTripsForDriver(driverId, {
    toIso: options.before,
    limit,
  });
  return trips.map(toDriverTripView);
}
