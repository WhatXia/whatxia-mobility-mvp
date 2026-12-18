/**
 * Single Source of Truth — carga la versión tarifaria vigente desde
 * public.fare_rules (una fila = una versión con vigencia [valid_from, valid_to)).
 * Fail-closed: sin versión vigente para la ciudad y la fecha → error.
 * Parámetros solo en DB: ni WhatsApp ni la app los definen ni los modifican.
 */
import { getSupabase } from "@/lib/supabase/client";
import type {
  CityTariffConfig,
  CommissionRule,
  FinalRoundingMode,
  SurchargeStacking,
  SurchargeTimeRule,
  UnitRounding,
} from "@/lib/tariff/types";

export type FareRulesDbRow = {
  id: string;
  currency: string;
  version_label?: string | null;
  valid_from?: string | null;
  valid_to?: string | null;
  time_zone?: string | null;
  distance_unit_rounding?: string | null;
  wait_unit_rounding?: string | null;
  final_rounding_unit?: number | null;
  final_rounding_mode?: string | null;
  surcharge_time_rule?: string | null;
  surcharge_stacking?: string | null;
  platform_fee_on_estimate?: boolean | null;
  pending_confirmation?: unknown;
  flag_drop: number;
  minimum_fare: number;
  min_distance_meters: number;
  increment_meters: number;
  increment_amount: number;
  wait_seconds: number;
  wait_amount: number;
  time_unit_seconds: number;
  time_amount: number;
  wait_speed_threshold_kmh: number | string;
  surcharge_night: number;
  surcharge_sunday_holiday: number;
  surcharge_airport: number;
  surcharge_whatxia: number;
  night_start_hour: number;
  night_end_hour: number;
  holiday_dates: unknown;
  airport_keywords: unknown;
  airport_center_lat: number | null;
  airport_center_lng: number | null;
  airport_radius_meters: number | null;
  cities: {
    slug: string;
    name: string;
    country_code: string;
  } | null;
};

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

function asNumber(value: number | string, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

/** Mapeo puro DB → CityTariffConfig (testeable sin red). */
export function mapFareRulesRowToCityTariff(row: FareRulesDbRow): CityTariffConfig {
  const slug = row.cities?.slug;
  const name = row.cities?.name;
  const countryCode = row.cities?.country_code;
  if (!slug || !name || !countryCode) {
    throw new Error("Tariff config: fila fare_rules sin ciudad/country_code asociados.");
  }

  return {
    citySlug: slug,
    cityName: name,
    countryCode: countryCode.toUpperCase(),
    currency: "COP",
    versionId: row.id,
    versionLabel: row.version_label ?? "legacy",
    validFrom: row.valid_from ?? null,
    validTo: row.valid_to ?? null,
    timeZone: row.time_zone || "America/Bogota",
    flagDrop: row.flag_drop,
    minimumFare: row.minimum_fare,
    minDistanceMeters: row.min_distance_meters,
    incrementMeters: row.increment_meters,
    incrementAmount: row.increment_amount,
    timeUnitSeconds: row.time_unit_seconds ?? 0,
    timeAmount: row.time_amount ?? 0,
    waitUnitSeconds: row.wait_seconds,
    waitAmount: row.wait_amount,
    waitSpeedThresholdKmh: asNumber(row.wait_speed_threshold_kmh, 5),
    surcharges: {
      night: row.surcharge_night,
      sundayHoliday: row.surcharge_sunday_holiday,
      airport: row.surcharge_airport,
      platform: row.surcharge_whatxia,
    },
    nightStartHour: row.night_start_hour,
    nightEndHour: row.night_end_hour,
    holidayDates: [],
    airport: {
      keywords: asStringArray(row.airport_keywords),
      centerLat: row.airport_center_lat,
      centerLng: row.airport_center_lng,
      radiusMeters: row.airport_radius_meters,
    },
    rounding: {
      distanceUnits: oneOf<UnitRounding>(row.distance_unit_rounding, ["floor", "ceil"], "floor"),
      waitUnits: oneOf<UnitRounding>(row.wait_unit_rounding, ["floor", "ceil"], "floor"),
      finalUnit: row.final_rounding_unit && row.final_rounding_unit > 0 ? row.final_rounding_unit : 100,
      finalMode: oneOf<FinalRoundingMode>(row.final_rounding_mode, ["half_up", "up", "down", "none"], "half_up"),
    },
    surchargeTimeRule: oneOf<SurchargeTimeRule>(row.surcharge_time_rule, ["trip_start", "any_overlap"], "trip_start"),
    surchargeStacking: oneOf<SurchargeStacking>(row.surcharge_stacking, ["sum", "max"], "sum"),
    platformFeeOnEstimate: row.platform_fee_on_estimate === true,
    pendingConfirmation: asStringArray(row.pending_confirmation),
  };
}

/** ¿La versión está vigente en `at`? Intervalo [valid_from, valid_to). */
export function versionCoversInstant(
  row: { valid_from?: string | null; valid_to?: string | null },
  at: Date,
): boolean {
  const t = at.getTime();
  const from = row.valid_from ? Date.parse(row.valid_from) : -Infinity;
  const to = row.valid_to ? Date.parse(row.valid_to) : Infinity;
  return t >= from && t < to;
}

/** Elige la única versión vigente en `at` (fail-closed si hay 0 o más de 1). */
export function pickVersionAt<T extends { valid_from?: string | null; valid_to?: string | null }>(
  rows: T[],
  at: Date,
  label: string,
): T {
  const matches = rows.filter((r) => versionCoversInstant(r, at));
  if (matches.length === 0) {
    throw new Error(`Tariff Engine: no hay versión tarifaria vigente para "${label}" en ${at.toISOString()}.`);
  }
  if (matches.length > 1) {
    throw new Error(`Tariff Engine: dos versiones vigentes para "${label}" en ${at.toISOString()}.`);
  }
  return matches[0];
}

/** Sin cache: una versión nueva se aplica en la siguiente cotización sin redeploy. */
export function clearTariffConfigCache(): void {
  // no-op (ya no hay cache en memoria)
}

const FARE_RULE_COLUMNS = `
  id, currency, version_label, valid_from, valid_to, time_zone,
  distance_unit_rounding, wait_unit_rounding, final_rounding_unit, final_rounding_mode,
  surcharge_time_rule, surcharge_stacking, platform_fee_on_estimate, pending_confirmation,
  flag_drop, minimum_fare, min_distance_meters, increment_meters, increment_amount,
  wait_seconds, wait_amount, time_unit_seconds, time_amount, wait_speed_threshold_kmh,
  surcharge_night, surcharge_sunday_holiday, surcharge_airport, surcharge_whatxia,
  night_start_hour, night_end_hour, holiday_dates, airport_keywords,
  airport_center_lat, airport_center_lng, airport_radius_meters,
  cities!inner ( slug, name, country_code )
`;

type RawRow = FareRulesDbRow & {
  cities: FareRulesDbRow["cities"] | FareRulesDbRow["cities"][];
};

function withCity(raw: RawRow): FareRulesDbRow {
  const cities = Array.isArray(raw.cities) ? raw.cities[0] ?? null : raw.cities;
  return { ...raw, cities };
}

/**
 * Versión tarifaria vigente para la ciudad en `at` (default: ahora).
 * Única fuente operativa — no hay fallback a archivos.
 */
export async function loadCityTariffConfig(
  citySlug: string,
  at: Date = new Date(),
): Promise<CityTariffConfig> {
  const normalized = citySlug.trim().toLowerCase();
  if (!normalized) throw new Error("Tariff config: citySlug vacío.");

  const { data, error } = await getSupabase()
    .from("fare_rules")
    .select(FARE_RULE_COLUMNS)
    .eq("active", true)
    .eq("cities.slug", normalized);

  if (error) {
    console.error("[tariff:config] error al leer fare_rules:", error);
    throw error;
  }
  const rows = ((data ?? []) as unknown as RawRow[]).map(withCity);
  return mapFareRulesRowToCityTariff(pickVersionAt(rows, at, normalized));
}

/** Una versión concreta por id (p. ej. la registrada en la cotización). */
export async function loadTariffVersionById(id: string): Promise<CityTariffConfig> {
  const { data, error } = await getSupabase()
    .from("fare_rules")
    .select(FARE_RULE_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("[tariff:config] error al leer versión:", error);
    throw error;
  }
  if (!data) throw new Error(`Tariff Engine: versión tarifaria ${id} inexistente.`);
  return mapFareRulesRowToCityTariff(withCity(data as unknown as RawRow));
}

type CommissionRow = {
  id: string;
  version_label: string;
  rate: number | string;
  valid_from: string;
  valid_to: string | null;
};

/** Comisión comercial vigente para la ciudad en `at` (platform_commission_rules). */
export async function loadCommissionRule(cityId: string, at: Date): Promise<CommissionRule | null> {
  const { data, error } = await getSupabase()
    .from("platform_commission_rules")
    .select("id, version_label, rate, valid_from, valid_to")
    .eq("city_id", cityId)
    .eq("active", true);
  if (error) {
    console.error("[tariff:commission] error al leer comisión:", error);
    throw error;
  }
  const rows = ((data ?? []) as CommissionRow[]).filter((r) => versionCoversInstant(r, at));
  if (rows.length !== 1) return null;
  const row = rows[0];
  return { id: row.id, versionLabel: row.version_label, rate: Number(row.rate), base: "final_charged" };
}
