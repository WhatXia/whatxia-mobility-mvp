/**
 * Taxímetro GPS (regla pura, sin red). Acumula la distancia y la espera reales
 * de un viaje IN_PROGRESS con los puntos que envía la app del conductor.
 *
 * Cada intervalo entre dos puntos se clasifica UNA sola vez:
 *   - velocidad < umbral de espera de la versión → segundos de espera
 *   - si no → metros recorridos (y segundos en movimiento)
 * Así distancia y espera nunca cobran el mismo intervalo.
 *
 * Puntos descartados (no avanzan el taxímetro):
 *   - fuera de orden o repetidos;
 *   - precisión peor que maxAccuracyM;
 *   - saltos imposibles (velocidad > maxSpeedKmh).
 * Huecos largos sin señal (> maxGapSeconds) se cuentan como movimiento en
 * línea recta (cota inferior; nunca se inventa espera).
 */

export type MeterPoint = { lat: number; lng: number; at: number; accuracyM?: number | null };

export type MeterState = {
  distanceMeters: number;
  waitSeconds: number;
  movingSeconds: number;
  points: number;
  rejectedPoints: number;
  last: { lat: number; lng: number; at: number } | null;
};

export type MeterOptions = {
  waitSpeedThresholdKmh: number;
  maxAccuracyM?: number;
  maxSpeedKmh?: number;
  maxGapSeconds?: number;
};

export const EMPTY_METER: MeterState = {
  distanceMeters: 0,
  waitSeconds: 0,
  movingSeconds: 0,
  points: 0,
  rejectedPoints: 0,
  last: null,
};

export function haversineMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function advanceMeter(state: MeterState, point: MeterPoint, options: MeterOptions): MeterState {
  const maxAccuracy = options.maxAccuracyM ?? 50;
  const maxSpeed = options.maxSpeedKmh ?? 130;
  const maxGap = options.maxGapSeconds ?? 120;
  const reject = (): MeterState => ({ ...state, rejectedPoints: state.rejectedPoints + 1 });

  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng) || !Number.isFinite(point.at)) return reject();
  if (point.accuracyM != null && point.accuracyM > maxAccuracy) return reject();
  const next = { lat: point.lat, lng: point.lng, at: point.at };
  if (!state.last) return { ...state, points: state.points + 1, last: next };

  const dt = (point.at - state.last.at) / 1000;
  if (dt <= 0) return reject();
  const d = haversineMeters(state.last, next);
  const kmh = (d / dt) * 3.6;
  if (kmh > maxSpeed) return reject();

  const base = { ...state, points: state.points + 1, last: next };
  if (dt > maxGap || kmh >= options.waitSpeedThresholdKmh) {
    return { ...base, distanceMeters: state.distanceMeters + d, movingSeconds: state.movingSeconds + dt };
  }
  return { ...base, waitSeconds: state.waitSeconds + dt };
}

/** ¿Hay datos medidos suficientes para liquidar con el taxímetro GPS? */
export function meterIsUsable(state: Pick<MeterState, "points">): boolean {
  return state.points >= 2;
}
