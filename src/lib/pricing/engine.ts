/**
 * Compatibilidad — Mobility debe preferir `@/lib/tariff`.
 * Este módulo delega al Tariff Engine (config = Supabase fare_rules + holidays).
 */
import type { FareQuote, RouteEstimate } from "@/lib/geo/types";
import { resolveCityFromPoint } from "@/lib/city/context";
import {
  calculateTariff,
  formatTariffCop,
  loadCityTariffConfig,
  tariffQuoteToFareQuote,
  type CityTariffConfig,
} from "@/lib/tariff";
import { isPublicHoliday, toIsoDateLocal } from "@/lib/tariff/holidays";
import type { FareContext, FareRules } from "@/lib/pricing/types";

export type { FareRules, FareContext };

export function formatFareCop(amount: number): string {
  return formatTariffCop(amount);
}

/** @deprecated Usar CityTariffConfig vía @/lib/tariff */
function fareRulesToCityConfig(
  rules: FareRules,
  citySlug: string,
): CityTariffConfig {
  return {
    citySlug,
    cityName: citySlug,
    countryCode: "CO",
    currency: "COP",
    versionId: null,
    versionLabel: "legacy-rules",
    validFrom: null,
    validTo: null,
    timeZone: "America/Bogota",
    flagDrop: rules.flagDrop,
    minimumFare: rules.minimumFare,
    minDistanceMeters: rules.minDistanceMeters,
    incrementMeters: rules.incrementMeters,
    incrementAmount: rules.incrementAmount,
    timeUnitSeconds: 0,
    timeAmount: 0,
    waitUnitSeconds: rules.waitSeconds,
    waitAmount: rules.waitAmount,
    waitSpeedThresholdKmh: 5,
    surcharges: {
      night: rules.surchargeNight,
      sundayHoliday: rules.surchargeSundayHoliday,
      airport: rules.surchargeAirport,
      platform: rules.surchargeWhatxia,
    },
    nightStartHour: rules.nightStartHour,
    nightEndHour: rules.nightEndHour,
    holidayDates: [],
    airport: {
      keywords: rules.airportKeywords,
      centerLat: rules.airportCenterLat,
      centerLng: rules.airportCenterLng,
      radiusMeters: rules.airportRadiusMeters,
    },
    // FareRules es la forma legacy: se calcula con las reglas legacy (exceso
    // sobre minDistanceMeters con ceil, sin redondeo final).
    rounding: { distanceUnits: "ceil", waitUnits: "floor", finalUnit: 100, finalMode: "none" },
    surchargeTimeRule: "trip_start",
    surchargeStacking: "sum",
    platformFeeOnEstimate: false,
    pendingConfirmation: [],
  };
}

/**
 * @deprecated Preferir estimateFare / calculateTariff desde @/lib/tariff.
 * Para certify: simula festivo con rules.holidayDates (no es runtime SSoT).
 */
export function calculateFareWithRules(
  route: RouteEstimate,
  rules: FareRules,
  context: FareContext = {},
): FareQuote {
  const config = fareRulesToCityConfig(rules, "legacy");
  const waitSeconds = context.waitSeconds ?? 0;
  const at = context.at ?? new Date();
  const iso = toIsoDateLocal(at);
  const isHoliday = (rules.holidayDates ?? []).includes(iso);

  const quote = calculateTariff({
    kind: "estimated",
    config,
    distanceMeters: route.distanceMeters,
    durationSeconds: route.durationSeconds,
    waitSeconds,
    waitSource: waitSeconds > 0 ? "provided" : "none",
    at,
    isPublicHoliday: isHoliday,
    origin: {
      lat: context.pickupLat ?? 0,
      lng: context.pickupLng ?? 0,
      label: context.pickupLabel,
    },
    destination: {
      lat: context.dropoffLat ?? 0,
      lng: context.dropoffLng ?? 0,
      label: context.dropoffLabel,
    },
    provider: "pricing_compat",
  });
  return tariffQuoteToFareQuote(quote);
}

/** Cotización vía Tariff Engine (fare_rules + holidays en Supabase). */
export async function calculateFare(
  route: RouteEstimate,
  context: FareContext = {},
): Promise<FareQuote> {
  let citySlug = context.citySlug?.trim().toLowerCase() ?? "";
  if (!citySlug && context.pickupLat != null && context.pickupLng != null) {
    const city = await resolveCityFromPoint({
      lat: context.pickupLat,
      lng: context.pickupLng,
    });
    citySlug = city?.slug ?? "";
  }
  if (!citySlug) {
    throw new Error(
      "calculateFare: no se pudo resolver la ciudad (citySlug o pickup).",
    );
  }
  const at = context.at ?? new Date();
  const config = await loadCityTariffConfig(citySlug, at);
  const waitSeconds = context.waitSeconds ?? 0;
  const holiday = await isPublicHoliday(config.countryCode, at, config.timeZone);

  const quote = calculateTariff({
    kind: "estimated",
    config,
    distanceMeters: route.distanceMeters,
    durationSeconds: route.durationSeconds,
    waitSeconds,
    waitSource: waitSeconds > 0 ? "provided" : "none",
    at,
    isPublicHoliday: holiday,
    origin: {
      lat: context.pickupLat ?? 0,
      lng: context.pickupLng ?? 0,
      label: context.pickupLabel,
    },
    destination: {
      lat: context.dropoffLat ?? 0,
      lng: context.dropoffLng ?? 0,
      label: context.dropoffLabel,
    },
    provider: "pricing_compat",
  });
  return tariffQuoteToFareQuote(quote);
}
