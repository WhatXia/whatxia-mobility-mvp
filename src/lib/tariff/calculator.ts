/**
 * Motor tarifario V1 — cálculo puro (sin red). Cotización y liquidación usan
 * esta misma función: solo cambian los datos (estimados vs. medidos).
 *
 * Fórmula (todos los parámetros vienen de la versión tarifaria):
 *   distancia  = unidades(distancia / incrementMeters) × incrementAmount
 *   espera     = unidades(espera / waitUnitSeconds) × waitAmount
 *   tiempo     = unidades((duración − espera) / timeUnitSeconds) × timeAmount
 *                (0 en Ibagué; nunca cobra el mismo intervalo que la espera)
 *   taxímetro  = banderazo + distancia + tiempo + espera
 *   oficial    = max(taxímetro, carrera mínima)
 *   recargos   = nocturno ⊕ dominical/festivo (una vez) + aeropuerto
 *   total      = redondeo(oficial + recargos + servicio por plataforma)
 *
 * unidades() = solo unidades completas (floor) o fracción cuenta (ceil), según
 * la versión. El redondeo final también lo define la versión.
 */
import { localIsoMinute, localParts } from "@/lib/tariff/local-time";
import type {
  CityTariffConfig,
  CommissionResult,
  CommissionRule,
  FinalRoundingMode,
  GeoRef,
  TariffBreakdown,
  TariffKind,
  TariffQuote,
  UnitRounding,
} from "@/lib/tariff/types";

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Hora local dentro de la ventana nocturna [start, end) de la versión. */
export function isNightTime(at: Date, config: CityTariffConfig): boolean {
  const hour = localParts(at, config.timeZone).hour;
  const start = config.nightStartHour;
  const end = config.nightEndHour;
  if (start === end) return false;
  if (start > end) return hour >= start || hour < end;
  return hour >= start && hour < end;
}

/** ¿Algún momento de [from, to) cae en la ventana nocturna? (regla any_overlap). */
export function intervalTouchesNight(from: Date, to: Date, config: CityTariffConfig): boolean {
  if (isNightTime(from, config)) return true;
  // Bogotá no tiene horario de verano: basta revisar cada cambio de hora.
  const STEP = 60_000;
  for (let t = from.getTime() + STEP; t < to.getTime(); t += STEP) {
    const d = new Date(t);
    if (localParts(d, config.timeZone).minute === 0 && isNightTime(d, config)) return true;
  }
  return false;
}

/** Domingo local O festivo → un solo recargo (nunca dos). */
export function appliesSundayHolidaySurcharge(
  at: Date,
  isPublicHoliday: boolean,
  timeZone = "America/Bogota",
): boolean {
  return localParts(at, timeZone).weekday === 0 || isPublicHoliday;
}

/** @deprecated Usar appliesSundayHolidaySurcharge + isPublicHoliday(Supabase). */
export function isSundayOrHoliday(at: Date, config: CityTariffConfig, isPublicHoliday = false): boolean {
  return appliesSundayHolidaySurcharge(at, isPublicHoliday, config.timeZone);
}

function normalize(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

function textMatchesAirport(text: string | undefined, keywords: string[]): boolean {
  if (!text || keywords.length === 0) return false;
  const haystack = normalize(text);
  return keywords.some((kw) => {
    const needle = normalize(kw);
    return needle.length > 0 && haystack.includes(needle);
  });
}

function pointNearAirport(point: GeoRef | undefined, config: CityTariffConfig): boolean {
  const { centerLat, centerLng, radiusMeters } = config.airport;
  if (!point || centerLat == null || centerLng == null || radiusMeters == null) return false;
  if (point.lat === 0 && point.lng === 0) return false;
  return haversineMeters(point.lat, point.lng, centerLat, centerLng) <= radiusMeters;
}

/** Origen o destino en el aeropuerto (por texto o por radio). */
export function isAirportTrip(
  origin: GeoRef | undefined,
  destination: GeoRef | undefined,
  config: CityTariffConfig,
): boolean {
  return (
    textMatchesAirport(origin?.label, config.airport.keywords) ||
    textMatchesAirport(destination?.label, config.airport.keywords) ||
    pointNearAirport(origin, config) ||
    pointNearAirport(destination, config)
  );
}

export function countUnits(value: number, unit: number, rounding: UnitRounding): number {
  if (!Number.isFinite(value) || value <= 0 || unit <= 0) return 0;
  // Tolerancia de punto flotante: 160,0000001 m no es una unidad extra.
  const units = value / unit;
  return rounding === "ceil" ? Math.ceil(units - 1e-9) : Math.floor(units + 1e-9);
}

/**
 * Unidades de distancia. Versiones V1 (minDistanceMeters = 0): desde el metro 0.
 * Versiones legacy (minDistanceMeters > 0): solo el exceso sobre la distancia
 * que cubre la carrera mínima, para liquidar igual que cuando estaban vigentes.
 */
export function distanceIncrementUnits(distanceMeters: number, config: CityTariffConfig): number {
  const billable = Math.max(0, distanceMeters - Math.max(0, config.minDistanceMeters));
  return countUnits(billable, config.incrementMeters, config.rounding.distanceUnits);
}

export function waitIncrementUnits(waitSeconds: number, config: CityTariffConfig): number {
  return countUnits(waitSeconds, config.waitUnitSeconds, config.rounding.waitUnits);
}

export function timeIncrementUnits(movingSeconds: number, config: CityTariffConfig): number {
  return countUnits(movingSeconds, config.timeUnitSeconds, "floor");
}

export function roundFinal(amount: number, unit: number, mode: FinalRoundingMode): number {
  if (!Number.isFinite(amount)) return 0;
  if (mode === "none" || unit <= 1) return Math.round(amount);
  const q = amount / unit;
  const r = mode === "up" ? Math.ceil(q - 1e-9) : mode === "down" ? Math.floor(q + 1e-9) : Math.floor(q + 0.5);
  return r * unit;
}

/** Redondeo al centenar half-up (presentación del rango estimado). */
export function roundTariffToHundred(amount: number): number {
  return roundFinal(amount, 100, "half_up");
}

export type CalculateTariffParams = {
  kind: TariffKind;
  config: CityTariffConfig;
  distanceMeters: number;
  durationSeconds: number;
  waitSeconds: number;
  waitSource: TariffBreakdown["waitSource"];
  /** Inicio del servicio (cotización: momento de la solicitud). */
  at: Date;
  /** Fin del servicio (cotización: at + duración estimada). */
  endAt?: Date;
  /** Festivo de la fecha local de inicio (public.holidays). */
  isPublicHoliday: boolean;
  origin?: GeoRef;
  destination?: GeoRef;
  provider: string;
};

/** @deprecated V1 decide con config.platformFeeOnEstimate (por versión). */
export const APPLY_CALL_SURCHARGE_ON_ESTIMATE = false;

export function calculateTariff(params: CalculateTariffParams): TariffQuote {
  const { config, at } = params;
  const distanceMeters = Math.max(0, params.distanceMeters);
  const durationSeconds = Math.max(0, params.durationSeconds);
  // La espera nunca supera la duración: el mismo segundo no es espera y marcha.
  const requestedWait = Math.max(0, params.waitSeconds);
  const waitSeconds = durationSeconds > 0 ? Math.min(requestedWait, durationSeconds) : requestedWait;
  const movingSeconds = Math.max(0, durationSeconds - waitSeconds);
  const endAt = params.endAt ?? new Date(at.getTime() + durationSeconds * 1000);

  const distanceUnits = distanceIncrementUnits(distanceMeters, config);
  const waitUnits = waitIncrementUnits(waitSeconds, config);
  const timeUnits = timeIncrementUnits(movingSeconds, config);
  const distanceValue = distanceUnits * config.incrementAmount;
  const waitValue = waitUnits * config.waitAmount;
  const timeValue = timeUnits * config.timeAmount;

  // Legacy (minDistanceMeters > 0): base = carrera mínima + exceso.
  // V1: banderazo + unidades, con piso en la carrera mínima.
  const legacyBase = config.minDistanceMeters > 0;
  const base = legacyBase ? config.minimumFare : config.flagDrop;
  const officialRaw = base + distanceValue + timeValue + waitValue;
  const minimumApplied = legacyBase
    ? distanceValue === 0 && timeValue === 0 && waitValue === 0
    : officialRaw < config.minimumFare;
  const officialFare = Math.max(officialRaw, config.minimumFare);

  const night =
    config.surchargeTimeRule === "any_overlap"
      ? intervalTouchesNight(at, endAt, config)
      : isNightTime(at, config);
  const sunday = appliesSundayHolidaySurcharge(at, params.isPublicHoliday, config.timeZone);
  let surchargeNight = night ? config.surcharges.night : 0;
  let surchargeSundayHoliday = sunday ? config.surcharges.sundayHoliday : 0;
  if (config.surchargeStacking === "max" && surchargeNight > 0 && surchargeSundayHoliday > 0) {
    if (surchargeNight >= surchargeSundayHoliday) surchargeSundayHoliday = 0;
    else surchargeNight = 0;
  }
  const surchargeAirport = isAirportTrip(params.origin, params.destination, config)
    ? config.surcharges.airport
    : 0;
  const surchargePlatform =
    params.kind === "final" || config.platformFeeOnEstimate ? config.surcharges.platform : 0;

  const totalExact = officialFare + surchargeNight + surchargeSundayHoliday + surchargeAirport + surchargePlatform;
  const total = roundFinal(totalExact, config.rounding.finalUnit, config.rounding.finalMode);

  const breakdown: TariffBreakdown = {
    tariffVersionId: config.versionId,
    tariffVersionLabel: config.versionLabel,
    timeZone: config.timeZone,
    localStart: localIsoMinute(at, config.timeZone),
    localEnd: params.kind === "final" || params.endAt ? localIsoMinute(endAt, config.timeZone) : null,
    flagDrop: base,
    distanceUnits,
    distanceValue,
    timeUnits,
    timeValue,
    waitUnits,
    waitValue,
    waitSecondsUsed: waitSeconds,
    movingSecondsUsed: movingSeconds,
    waitSource: params.waitSource,
    officialRaw,
    minimumFare: config.minimumFare,
    officialFare,
    minimumApplied,
    surchargeNight,
    surchargeSundayHoliday,
    surchargeAirport,
    surchargePlatform,
    totalExact,
    roundingAdjustment: total - totalExact,
    total,
    isPublicHoliday: params.isPublicHoliday,
    pendingConfirmation: config.pendingConfirmation,
  };

  return {
    kind: params.kind,
    citySlug: config.citySlug,
    amount: total,
    currency: config.currency,
    distanceMeters,
    durationSeconds,
    distanceKm: Math.round((distanceMeters / 1000) * 10) / 10,
    durationMin: Math.max(1, Math.round(durationSeconds / 60)),
    breakdown,
    provider: params.provider,
  };
}

/**
 * Comisión comercial (no es tarifa): rate × valor final cobrado, redondeo al
 * peso half-up. El servicio por plataforma es un concepto distinto y queda en
 * el desglose de la tarifa; aquí no se vuelve a sumar.
 */
export function calculateCommission(finalCharged: number, rule: CommissionRule): CommissionResult {
  const base = Math.max(0, Math.round(finalCharged));
  const amount = Math.floor(base * rule.rate + 0.5 + 1e-9);
  return {
    ruleId: rule.id,
    versionLabel: rule.versionLabel,
    rate: rule.rate,
    base,
    amount,
    driverNet: base - amount,
  };
}

/** Presentación al usuario: siempre redondeado al centenar. */
export function formatTariffCop(amount: number): string {
  return `$${roundTariffToHundred(amount).toLocaleString("es-CO")} COP`;
}
