/**
 * Motor tarifario ↔ viaje: taxímetro GPS, liquidación con datos medidos y
 * registro histórico (versión, desglose, diferencia y comisión).
 *
 * Todo cálculo pasa por estimateFare/finalizeFare → calculateTariff: no hay
 * fórmulas aquí, solo datos de entrada y persistencia.
 */
import { getSupabase } from "@/lib/supabase/client";
import { calculateCommission } from "@/lib/tariff/calculator";
import { loadCityTariffConfig, loadCommissionRule } from "@/lib/tariff/config-loader";
import { finalizeFare } from "@/lib/tariff/engine";
import { EMPTY_METER, advanceMeter, meterIsUsable, type MeterPoint, type MeterState } from "@/lib/tariff/meter";
import type { CommissionResult, GeoRef, TariffQuote } from "@/lib/tariff/types";

/** Datos medidos de un viaje (columnas meter_* de trips). */
export type TripMeterRow = {
  meter_distance_meters: number | null;
  meter_wait_seconds: number | null;
  meter_moving_seconds: number | null;
  meter_points: number | null;
  meter_rejected_points: number | null;
  meter_last_lat: number | null;
  meter_last_lng: number | null;
  meter_last_at: string | null;
};

export function meterFromRow(row: TripMeterRow | null | undefined): MeterState {
  if (!row || row.meter_points == null) return EMPTY_METER;
  return {
    distanceMeters: row.meter_distance_meters ?? 0,
    waitSeconds: row.meter_wait_seconds ?? 0,
    movingSeconds: row.meter_moving_seconds ?? 0,
    points: row.meter_points ?? 0,
    rejectedPoints: row.meter_rejected_points ?? 0,
    last:
      row.meter_last_lat != null && row.meter_last_lng != null && row.meter_last_at
        ? { lat: row.meter_last_lat, lng: row.meter_last_lng, at: Date.parse(row.meter_last_at) }
        : null,
  };
}

export function meterToRow(state: MeterState): TripMeterRow {
  return {
    meter_distance_meters: Math.round(state.distanceMeters),
    meter_wait_seconds: Math.round(state.waitSeconds),
    meter_moving_seconds: Math.round(state.movingSeconds),
    meter_points: state.points,
    meter_rejected_points: state.rejectedPoints,
    meter_last_lat: state.last?.lat ?? null,
    meter_last_lng: state.last?.lng ?? null,
    meter_last_at: state.last ? new Date(state.last.at).toISOString() : null,
  };
}

/** Taxímetro en cero al iniciar el viaje (se agrega al UPDATE de startTrip). */
export const METER_START_PATCH: TripMeterRow = meterToRow(EMPTY_METER);

const METER_COLUMNS =
  "id, started_at, meter_distance_meters, meter_wait_seconds, meter_moving_seconds, meter_points, meter_rejected_points, meter_last_lat, meter_last_lng, meter_last_at, cities ( slug )";

type MeterTripRow = TripMeterRow & {
  id: string;
  started_at: string | null;
  cities: { slug: string } | { slug: string }[] | null;
};

const thresholdCache = new Map<string, { kmh: number; until: number }>();

async function waitThresholdKmh(citySlug: string, at: Date): Promise<number> {
  const key = `${citySlug}:${at.toISOString().slice(0, 13)}`;
  const hit = thresholdCache.get(key);
  if (hit && hit.until > Date.now()) return hit.kmh;
  const config = await loadCityTariffConfig(citySlug, at);
  thresholdCache.set(key, { kmh: config.waitSpeedThresholdKmh, until: Date.now() + 5 * 60_000 });
  return config.waitSpeedThresholdKmh;
}

/**
 * Avanza el taxímetro del viaje IN_PROGRESS del conductor con un punto GPS.
 * Mejor esfuerzo: un fallo aquí nunca rechaza la ubicación del conductor.
 * Escritura optimista sobre meter_points: si otro punto ganó, se descarta este.
 */
export async function recordTripMeterPoint(driverId: string, point: MeterPoint): Promise<void> {
  try {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from("trips")
      .select(METER_COLUMNS)
      .eq("driver_id", driverId)
      .eq("status", "IN_PROGRESS")
      .limit(1);
    if (error) throw error;
    const trip = (data?.[0] ?? null) as MeterTripRow | null;
    if (!trip || !trip.started_at) return;
    if (point.at < Date.parse(trip.started_at)) return; // punto anterior al inicio

    const city = Array.isArray(trip.cities) ? trip.cities[0] : trip.cities;
    if (!city?.slug) return;
    const kmh = await waitThresholdKmh(city.slug, new Date(trip.started_at));

    const before = meterFromRow(trip);
    const after = advanceMeter(before, point, { waitSpeedThresholdKmh: kmh });
    let update = supabase.from("trips").update(meterToRow(after)).eq("id", trip.id).eq("status", "IN_PROGRESS");
    update = trip.meter_points == null ? update.is("meter_points", null) : update.eq("meter_points", trip.meter_points);
    const { error: updateError } = await update;
    if (updateError) throw updateError;
  } catch (error) {
    console.error("[tariff:meter] no se pudo registrar el punto:", error);
  }
}

/** Lee el taxímetro de un viaje (liquidación). */
export async function loadTripMeter(tripId: string): Promise<MeterState> {
  const { data, error } = await getSupabase()
    .from("trips")
    .select(
      "meter_distance_meters, meter_wait_seconds, meter_moving_seconds, meter_points, meter_rejected_points, meter_last_lat, meter_last_lng, meter_last_at",
    )
    .eq("id", tripId)
    .maybeSingle();
  if (error) {
    console.error("[tariff:meter] error al leer el taxímetro:", error);
    return EMPTY_METER;
  }
  return meterFromRow(data as TripMeterRow | null);
}

export type MeasuredTrip = {
  source: "gps_meter" | "estimate_fallback" | "route_estimate";
  distanceMeters: number;
  durationSeconds: number;
  waitSeconds: number;
};

/**
 * Datos de liquidación: los medidos por el taxímetro GPS si existen; si no
 * (viaje sin app o sin señal), la distancia estimada de la cotización y espera
 * 0. Nunca se inventa espera (pendiente de confirmación: qué cobrar sin GPS).
 */
export function measuredTripData(input: {
  meter: MeterState;
  startedAt: Date;
  finishedAt: Date;
  estimatedDistanceMeters: number | null;
}): MeasuredTrip {
  const durationSeconds = Math.max(1, Math.round((input.finishedAt.getTime() - input.startedAt.getTime()) / 1000));
  if (meterIsUsable(input.meter)) {
    return {
      source: "gps_meter",
      distanceMeters: Math.round(input.meter.distanceMeters),
      durationSeconds,
      waitSeconds: Math.min(durationSeconds, Math.round(input.meter.waitSeconds)),
    };
  }
  return {
    source: "estimate_fallback",
    distanceMeters: input.estimatedDistanceMeters ?? 0,
    durationSeconds,
    waitSeconds: 0,
  };
}

export type FareSettlementRecord = {
  quote: TariffQuote;
  measured: MeasuredTrip;
  commission: CommissionResult | null;
  quotedFare: number | null;
  /** Columnas a guardar en trips junto con COMPLETED. */
  patch: Record<string, unknown>;
};

/** Liquida con el mismo motor que la cotización y arma el registro histórico. */
/**
 * Taxímetro GPS en la liquidación: TARIFF_GPS_METER=on. Apagado por defecto:
 * se liquida como siempre, con la distancia y duración estimadas de la ruta y
 * la espera deducida de la velocidad (mismo cálculo para WhatsApp y app).
 */
export function isGpsMeterSettlementEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.TARIFF_GPS_METER ?? "off").trim().toLowerCase() === "on";
}

export async function settleFareWithMeter(input: {
  tripId: string;
  cityId: string;
  citySlug: string;
  startedAt: Date;
  finishedAt: Date;
  estimatedDistanceMeters: number | null;
  estimatedDurationSeconds?: number | null;
  quotedFare: number | null;
  origin?: GeoRef;
  destination?: GeoRef;
}): Promise<FareSettlementRecord> {
  const meter = await loadTripMeter(input.tripId);
  const gps = isGpsMeterSettlementEnabled();
  const elapsedSeconds = Math.max(1, Math.round((input.finishedAt.getTime() - input.startedAt.getTime()) / 1000));
  const measured: MeasuredTrip = gps
    ? measuredTripData({
        meter,
        startedAt: input.startedAt,
        finishedAt: input.finishedAt,
        estimatedDistanceMeters: input.estimatedDistanceMeters,
      })
    : {
        source: "route_estimate",
        distanceMeters: input.estimatedDistanceMeters ?? 0,
        durationSeconds: input.estimatedDurationSeconds ?? elapsedSeconds,
        waitSeconds: 0,
      };

  const quote = await finalizeFare({
    citySlug: input.citySlug,
    origin: input.origin,
    destination: input.destination,
    distanceMeters: measured.distanceMeters,
    durationSeconds: measured.durationSeconds,
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    ...(gps ? { waitSeconds: measured.waitSeconds, deriveWaitFromSpeed: false } : { deriveWaitFromSpeed: true }),
  });

  // La comisión es comercial: si falta su regla, la tarifa igual se liquida.
  let commission: CommissionResult | null = null;
  try {
    const rule = await loadCommissionRule(input.cityId, input.startedAt);
    commission = rule ? calculateCommission(quote.amount, rule) : null;
  } catch (error) {
    console.error("[tariff:commission] sin comisión para el viaje:", { tripId: input.tripId, error });
  }

  const patch: Record<string, unknown> = {
    final_fare_rule_id: quote.breakdown.tariffVersionId,
    final_breakdown: {
      ...quote.breakdown,
      measured,
      meter: { points: meter.points, rejectedPoints: meter.rejectedPoints, movingSeconds: Math.round(meter.movingSeconds) },
    },
    fare_difference: input.quotedFare != null ? quote.amount - input.quotedFare : null,
    commission_rule_id: commission?.ruleId ?? null,
    commission_rate: commission?.rate ?? null,
    commission_amount: commission?.amount ?? null,
    driver_net_amount: commission?.driverNet ?? null,
  };

  return { quote, measured, commission, quotedFare: input.quotedFare, patch };
}

/** Columnas de cotización a guardar al crear el viaje. */
export function quoteRecordPatch(quote: {
  tariff?: { versionId: string | null; breakdown: unknown; quotedAt: string };
}): Record<string, unknown> {
  if (!quote.tariff) return {};
  return {
    quote_fare_rule_id: quote.tariff.versionId,
    quote_breakdown: quote.tariff.breakdown,
    quoted_at: quote.tariff.quotedAt,
  };
}
