/**
 * Reglas puras del mapa del Panel de Pruebas (sin DOM ni Google Maps), para
 * poder probarlas con node:test.
 */
import { decodePolyline, type PolylinePoint } from "@/lib/geo/polyline";
import type { RouteEstimate } from "@/lib/geo/types";

export type PickTarget = "pickup" | "dropoff";

/** Coordenadas del clic, redondeadas a 6 decimales (~10 cm). */
export function roundCoordinate(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/**
 * Tras fijar un punto con un clic, cuál se fija con el siguiente: primero el
 * origen, luego el destino; después alterna salvo que el operador elija.
 */
export function nextPickTarget(just: PickTarget): PickTarget {
  return just === "pickup" ? "dropoff" : "pickup";
}

/**
 * Trazo a dibujar: la ruta del proveedor (Routes API) si la hay; si no, la
 * línea recta entre origen y destino, marcada como aproximada.
 */
export function routePath(
  pickup: PolylinePoint | null,
  dropoff: PolylinePoint | null,
  route: Pick<RouteEstimate, "polylineEncoded"> | null | undefined,
): { points: PolylinePoint[]; exact: boolean } {
  if (route?.polylineEncoded) {
    const points = decodePolyline(route.polylineEncoded);
    if (points.length > 1) return { points, exact: true };
  }
  return { points: pickup && dropoff ? [pickup, dropoff] : [], exact: false };
}

/** Punto válido para el mapa (no vacío ni fuera de rango). */
export function parsePoint(lat: string, lng: string): PolylinePoint | null {
  if (lat.trim() === "" || lng.trim() === "") return null;
  const a = Number(lat.replace(",", "."));
  const b = Number(lng.replace(",", "."));
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a) > 90 || Math.abs(b) > 180) return null;
  return { lat: a, lng: b };
}
