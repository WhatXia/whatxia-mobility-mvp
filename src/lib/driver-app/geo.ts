/** Distancia en línea recta (Haversine), en metros. */
export function haversineMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

/**
 * ETA urbana aproximada desde distancia en línea recta.
 * Factor de tortuosidad 1.4 y 22 km/h promedio en ciudad intermedia.
 * Solo orientativo para la tarjeta de oferta; la ruta real la da Routes.
 */
export function roughUrbanEtaSeconds(straightMeters: number): number {
  const roadMeters = straightMeters * 1.4;
  const metersPerSecond = 22_000 / 3600;
  return Math.max(60, Math.round(roadMeters / metersPerSecond));
}

export function isValidCoordinate(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}
