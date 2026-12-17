/**
 * Ruta para el mapa de la app (Google Routes desde el servidor; la llave
 * nunca sale del backend). Destino según el estado del viaje:
 * ASSIGNED / ETA_INFORMED → recogida; IN_PROGRESS → destino.
 *
 * Costo: cada llamada es una petición a Routes API. La app la pide al cambiar
 * de etapa y como máximo cada 60 s.
 */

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

/** Decodificador del formato "encoded polyline" de Google (precisión 1e5). */
export function decodePolyline(encoded: string): RoutePoint[] {
  const points: RoutePoint[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const next = (): number | null => {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      if (index >= encoded.length) return null;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    const dLat = next();
    const dLng = next();
    if (dLat == null || dLng == null) break;
    lat += dLat;
    lng += dLng;
    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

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
