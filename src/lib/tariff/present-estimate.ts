/**
 * Presentación de tarifa estimada (no altera el cálculo ni lo persistido).
 * Pasajero y conductor deben ver el mismo rango X … X+$3.000.
 */

import { roundTariffToHundred } from "@/lib/tariff/calculator";

/** Margen fijo solo para UI del rango estimado. */
export const ESTIMATED_FARE_RANGE_MARGIN_COP = 3000;

export function formatCopSymbol(amount: number): string {
  return `$${roundTariffToHundred(amount).toLocaleString("es-CO")}`;
}

/** Línea de tarifa estimada para oferta al conductor (sin aviso de taxímetro). */
export function formatEstimatedFareRangeLine(calculatedAmount: number): string {
  const minLabel = formatCopSymbol(calculatedAmount);
  const maxLabel = formatCopSymbol(
    calculatedAmount + ESTIMATED_FARE_RANGE_MARGIN_COP,
  );
  return `💰 Tarifa estimada: ${minLabel} - ${maxLabel}`;
}

/** Bloque completo para resumen al pasajero. */
export function formatEstimatedFareRangePassenger(
  calculatedAmount: number,
): string {
  const minLabel = formatCopSymbol(calculatedAmount);
  const maxLabel = formatCopSymbol(
    calculatedAmount + ESTIMATED_FARE_RANGE_MARGIN_COP,
  );
  return [
    `💰 Tarifa estimada: ${minLabel} - ${maxLabel}`,
    "",
    "El valor final será el que marque el taxímetro, de acuerdo con la tarifa oficial vigente, más $800 por solicitud del servicio.",
  ].join("\n");
}

/**
 * Componentes de la cotización para el pasajero (variable {{components}} de
 * P_QUOTE_CONFIRM). Solo presenta el desglose del motor; no calcula nada.
 */
export function formatFareComponentsForPassenger(b: {
  flagDrop: number;
  distanceValue: number;
  waitValue: number;
  minimumApplied: boolean;
  officialFare: number;
  surchargeNight: number;
  surchargeSundayHoliday: number;
  surchargeAirport: number;
  surchargePlatform: number;
}): string {
  const money = (n: number) => `$${Math.round(n).toLocaleString("es-CO")}`;
  const lines = b.minimumApplied
    ? [`• Carrera mínima: ${money(b.officialFare)}`]
    : [`• Banderazo: ${money(b.flagDrop)}`, `• Recorrido: ${money(b.distanceValue)}`];
  if (b.waitValue > 0) lines.push(`• Espera: ${money(b.waitValue)}`);
  if (b.surchargeNight > 0) lines.push(`• Recargo nocturno: ${money(b.surchargeNight)}`);
  if (b.surchargeSundayHoliday > 0) lines.push(`• Recargo dominical/festivo: ${money(b.surchargeSundayHoliday)}`);
  if (b.surchargeAirport > 0) lines.push(`• Servicio al aeropuerto: ${money(b.surchargeAirport)}`);
  if (b.surchargePlatform > 0) lines.push(`• Servicio por plataforma: ${money(b.surchargePlatform)}`);
  return lines.join("\n");
}
