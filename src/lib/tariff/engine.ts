/**
 * Tariff Engine V1 — API pública para Mobility y futuros canales.
 *
 * Mobility solicita tarifas; nunca implementa fórmulas.
 * Configuración: única fuente = Supabase public.fare_rules (versiones con
 * vigencia). Cotización: versión vigente al solicitar. Liquidación: versión
 * vigente al iniciar el viaje. Misma fórmula en ambos casos.
 */

import { formatTariffCop } from "@/lib/tariff/calculator";
import { loadCityTariffConfig } from "@/lib/tariff/config-loader";
import { getTariffProvider, setTariffProvider, resetTariffProvider } from "@/lib/tariff/provider";
import type {
  CityTariffConfig,
  EstimateFareInput,
  FinalizeFareInput,
  TariffProvider,
  TariffQuote,
} from "@/lib/tariff/types";

export { formatTariffCop };
export type { CityTariffConfig, EstimateFareInput, FinalizeFareInput, TariffQuote, TariffProvider };

/** Versión tarifaria vigente de la ciudad en `at` (SSoT: Supabase). */
export async function resolveCityTariff(citySlug: string, at: Date = new Date()): Promise<CityTariffConfig> {
  return loadCityTariffConfig(citySlug, at);
}

/** Tarifa estimada antes de aceptar el servicio (ciudades FARE). */
export async function estimateFare(input: EstimateFareInput): Promise<TariffQuote> {
  const at = input.at ?? new Date();
  const config = await resolveCityTariff(input.citySlug, at);
  const quote = await getTariffProvider().estimate({ ...input, at }, config);

  console.log("[tariff:estimate]", {
    city: config.citySlug,
    version: config.versionLabel,
    amount: quote.amount,
    distanceMeters: input.distanceMeters,
    durationSeconds: input.durationSeconds,
    provider: quote.provider,
    breakdown: quote.breakdown,
  });
  return quote;
}

/** Tarifa definitiva al terminar el viaje (ciudades FARE). */
export async function finalizeFare(input: FinalizeFareInput): Promise<TariffQuote> {
  const config = await resolveCityTariff(input.citySlug, input.startedAt);
  const quote = await getTariffProvider().finalize(input, config);

  console.log("[tariff:final]", {
    city: config.citySlug,
    version: config.versionLabel,
    amount: quote.amount,
    distanceMeters: input.distanceMeters,
    durationSeconds: input.durationSeconds,
    waitSeconds: quote.breakdown.waitSecondsUsed,
    waitSource: quote.breakdown.waitSource,
    startedAt: input.startedAt.toISOString(),
    finishedAt: input.finishedAt.toISOString(),
    provider: quote.provider,
    breakdown: quote.breakdown,
  });
  return quote;
}

export { setTariffProvider, resetTariffProvider };
