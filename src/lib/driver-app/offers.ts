/**
 * Rechazo de ofertas desde la app. Reutiliza trip_driver_exclusions (la misma
 * tabla que excluye a un conductor tras cancelar): el viaje deja de ofrecerse
 * a ese conductor, sin afectar a los demás ni otros viajes.
 */

import { getSupabase } from "@/lib/supabase/client";
import { getTrip } from "@/lib/trips";

export type OfferRejectReason = "rejected" | "timeout";

export type RejectResult =
  | { ok: true; trip_id: string; reason: OfferRejectReason }
  | { ok: false; httpStatus: 400 | 404 | 409; reason: "BAD_REASON" | "TRIP_NOT_FOUND" | "NOT_OFFERED" };

export function isOfferRejectReason(value: unknown): value is OfferRejectReason {
  return value === "rejected" || value === "timeout";
}

export async function rejectServiceOffer(
  driverId: string,
  tripId: string,
  reason: unknown,
): Promise<RejectResult> {
  const why: unknown = reason ?? "rejected";
  if (!isOfferRejectReason(why)) {
    return { ok: false, httpStatus: 400, reason: "BAD_REASON" };
  }

  const trip = await getTrip(tripId);
  if (!trip) return { ok: false, httpStatus: 404, reason: "TRIP_NOT_FOUND" };
  if (trip.status !== "SEARCHING") {
    return { ok: false, httpStatus: 409, reason: "NOT_OFFERED" };
  }

  const supabase = getSupabase();
  const row = { trip_id: tripId, driver_id: driverId, reason: why, source: "driver_app" };
  let { error } = await supabase
    .from("trip_driver_exclusions")
    .upsert(row, { onConflict: "trip_id,driver_id" });

  if (error && /reason|source/.test(error.message ?? "")) {
    // Migración 052 pendiente: registrar sin motivo.
    ({ error } = await supabase
      .from("trip_driver_exclusions")
      .upsert({ trip_id: tripId, driver_id: driverId }, { onConflict: "trip_id,driver_id" }));
  }
  if (error) {
    console.error("[driver-app] error al registrar rechazo:", error);
    throw error;
  }

  console.log("[dispatch] oferta rechazada desde la app:", { tripId, driverId, reason: why });
  return { ok: true, trip_id: tripId, reason: why };
}
