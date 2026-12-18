/**
 * Ruta para el mapa de la app (Google Routes desde el servidor; la llave
 * nunca sale del backend). Destino según el estado del viaje:
 * ASSIGNED / ETA_INFORMED → recogida; IN_PROGRESS → destino.
 *
 * Costo: cada llamada es una petición a Routes API. La app la pide al cambiar
 * de etapa y como máximo cada 60 s.
 */

import { decodePolyline } from "@/lib/geo/polyline";
import { estimateRoute } from "@/lib/geo/routes";
import { getTrip } from "@/lib/trips";
import { isValidCoordinate } from "./geo";

export type RoutePoint = { lat: number; lng: number };

export type DriverRouteResult =
  | {
      ok: true;
      target: "pickup" | "dropoff";
      distance_meters: number;
      duration_seconds: number;
      points: RoutePoint[];
    }
  | {
      ok: false;
      httpStatus: 400 | 403 | 404 | 409 | 502;
      reason: "BAD_ORIGIN" | "FORBIDDEN" | "TRIP_NOT_FOUND" | "NO_TARGET" | "ROUTE_UNAVAILABLE";
    };

export { decodePolyline };

export async function getDriverRoute(
  driverId: string,
  tripId: string,
  origin: { lat: unknown; lng: unknown },
): Promise<DriverRouteResult> {
  if (!isValidCoordinate(origin.lat, origin.lng)) {
    return { ok: false, httpStatus: 400, reason: "BAD_ORIGIN" };
  }
  const trip = await getTrip(tripId);
  if (!trip) return { ok: false, httpStatus: 404, reason: "TRIP_NOT_FOUND" };
  if (trip.assignedDriverId !== driverId) {
    return { ok: false, httpStatus: 403, reason: "FORBIDDEN" };
  }

  const toPickup = trip.status === "ASSIGNED" || trip.status === "ETA_INFORMED";
  const toDropoff = trip.status === "IN_PROGRESS";
  const lat = toPickup ? trip.pickupLat : toDropoff ? trip.dropoffLat : null;
  const lng = toPickup ? trip.pickupLng : toDropoff ? trip.dropoffLng : null;
  if (lat == null || lng == null) {
    return { ok: false, httpStatus: 409, reason: "NO_TARGET" };
  }

  const from = { lat: origin.lat as number, lng: origin.lng as number };
  try {
    const route = await estimateRoute(from, { lat, lng });
    const points = route.polylineEncoded
      ? decodePolyline(route.polylineEncoded)
      : [from, { lat, lng }];
    return {
      ok: true,
      target: toPickup ? "pickup" : "dropoff",
      distance_meters: route.distanceMeters,
      duration_seconds: route.durationSeconds,
      points,
    };
  } catch (error) {
    console.error("[driver-app] ruta no disponible:", error);
    return { ok: false, httpStatus: 502, reason: "ROUTE_UNAVAILABLE" };
  }
}
