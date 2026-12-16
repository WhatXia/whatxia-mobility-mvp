/**
 * Periodos de producción del conductor en hora de Colombia (UTC-5, sin DST).
 * Puro y sin red: testeable.
 */

export type EarningsPeriod = "day" | "week" | "month";

const BOGOTA_OFFSET_MS = -5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function isEarningsPeriod(value: unknown): value is EarningsPeriod {
  return value === "day" || value === "week" || value === "month";
}

/**
 * Inicio (incluido) y fin (excluido) del periodo que contiene `now`.
 * La semana empieza el lunes, como en la liquidación operativa.
 */
export function periodRange(
  period: EarningsPeriod,
  now: Date = new Date(),
): { from: Date; to: Date } {
  // "Reloj local" de Bogotá representado en un Date UTC.
  const local = new Date(now.getTime() + BOGOTA_OFFSET_MS);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  const d = local.getUTCDate();

  let fromLocal: number;
  let toLocal: number;

  if (period === "day") {
    fromLocal = Date.UTC(y, m, d);
    toLocal = fromLocal + DAY_MS;
  } else if (period === "week") {
    const weekday = (local.getUTCDay() + 6) % 7; // lunes = 0
    fromLocal = Date.UTC(y, m, d - weekday);
    toLocal = fromLocal + 7 * DAY_MS;
  } else {
    fromLocal = Date.UTC(y, m, 1);
    toLocal = Date.UTC(y, m + 1, 1);
  }

  return {
    from: new Date(fromLocal - BOGOTA_OFFSET_MS),
    to: new Date(toLocal - BOGOTA_OFFSET_MS),
  };
}
