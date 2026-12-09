/**
 * Ofertas de servicio a conductores por WhatsApp.
 *
 * Restaura el canal que se retiró en 4d5edc0 ("route driver offers to app
 * only"). Es ADICIONAL a WhatXia Driver: la app sigue listando los viajes en
 * búsqueda y el primer conductor que acepta, por cualquier canal, se queda
 * con el viaje (asignación atómica en `tryAssignTrip`).
 *
 * Interruptor: DRIVER_OFFERS_WHATSAPP=off|false|0 desactiva el envío.
 * Sin la variable (o con cualquier otro valor) el canal está activo.
 */
import { resolveOfferOrigin } from "@/lib/booking/intent";
import {
  ESTIMATED_FARE_RANGE_MARGIN_COP,
  formatCopSymbol,
} from "@/lib/tariff/present-estimate";
import type { DriverRow } from "@/lib/supabase/drivers";
import type { Trip } from "@/lib/trips";
import { acceptButtonId, rejectButtonId } from "./button-ids";

export type OfferButton = { id: string; title: string };

export type WhatsAppOfferDeps = {
  sendButtons(to: string, body: string, buttons: OfferButton[]): Promise<unknown>;
  /** Texto D_TRIP_OFFER del CMS con sus variables. */
  renderOffer(vars: Record<string, string>): Promise<string>;
  /** Línea de reputación del pasajero; puede fallar (no bloquea el envío). */
  passengerReputationLine(trip: Trip): Promise<string>;
};

export type WhatsAppOfferResult = {
  enabled: boolean;
  sent: string[];
  failed: { phone: string; reason: string }[];
};

const DISABLED_VALUES = new Set(["off", "false", "0", "no"]);

export function isWhatsAppDriverOffersEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const raw = env.DRIVER_OFFERS_WHATSAPP?.trim().toLowerCase();
  return !raw || !DISABLED_VALUES.has(raw);
}

/** Variables de D_TRIP_OFFER (mismas que antes de 4d5edc0). */
export function offerTemplateVars(trip: Trip, passengerLine: string): Record<string, string> {
  return {
    pickup: resolveOfferOrigin(trip.pickupNeighborhood, trip.pickupLabel),
    dropoff: trip.dropoffLabel?.trim() || "Por confirmar",
    min: trip.quotedFare != null ? formatCopSymbol(trip.quotedFare) : "—",
    max:
      trip.quotedFare != null
        ? formatCopSymbol(trip.quotedFare + ESTIMATED_FARE_RANGE_MARGIN_COP)
        : "—",
    passenger_line: passengerLine,
    tripId: trip.id,
  };
}

export function offerButtons(tripId: string): OfferButton[] {
  return [
    { id: acceptButtonId(tripId), title: "↩️ Aceptar" },
    { id: rejectButtonId(tripId), title: "❌ Rechazar" },
  ];
}

/** Envía la oferta 1:1 a cada conductor elegible. Nunca lanza. */
export async function sendWhatsAppTripOffers(
  trip: Trip,
  drivers: Pick<DriverRow, "id" | "phone">[],
  deps: WhatsAppOfferDeps,
  env: Record<string, string | undefined> = process.env,
): Promise<WhatsAppOfferResult> {
  if (!isWhatsAppDriverOffersEnabled(env)) {
    console.log("[dispatch:whatsapp-offer] canal desactivado (DRIVER_OFFERS_WHATSAPP)", {
      tripId: trip.id,
    });
    return { enabled: false, sent: [], failed: [] };
  }
  if (drivers.length === 0) {
    return { enabled: true, sent: [], failed: [] };
  }

  let passengerLine = "";
  try {
    passengerLine = await deps.passengerReputationLine(trip);
  } catch (error) {
    // Antes de 4d5edc0 este fallo cortaba la oferta. Ahora solo se omite la línea.
    console.error("[dispatch:whatsapp-offer] reputación no disponible; oferta sin esa línea", {
      tripId: trip.id,
      error,
    });
  }

  let body: string;
  try {
    body = await deps.renderOffer(offerTemplateVars(trip, passengerLine));
  } catch (error) {
    console.error("[dispatch:whatsapp-offer] no se pudo armar D_TRIP_OFFER", { tripId: trip.id, error });
    return {
      enabled: true,
      sent: [],
      failed: drivers.map((driver) => ({ phone: driver.phone, reason: "render_failed" })),
    };
  }

  const buttons = offerButtons(trip.id);
  const results = await Promise.allSettled(
    drivers.map((driver) => deps.sendButtons(driver.phone, body, buttons)),
  );

  const outcome: WhatsAppOfferResult = { enabled: true, sent: [], failed: [] };
  results.forEach((result, index) => {
    const phone = drivers[index].phone;
    if (result.status === "fulfilled") {
      outcome.sent.push(phone);
    } else {
      outcome.failed.push({ phone, reason: String(result.reason) });
    }
  });

  console.log("[dispatch:whatsapp-offer] ofertas enviadas", {
    tripId: trip.id,
    sent: outcome.sent.length,
    failed: outcome.failed.length,
  });
  for (const failure of outcome.failed) {
    console.error("[dispatch:whatsapp-offer] fallo al notificar", { tripId: trip.id, ...failure });
  }
  return outcome;
}

/** Dependencias reales (Meta, CMS, reputación). Carga diferida. */
export function defaultWhatsAppOfferDeps(): WhatsAppOfferDeps {
  return {
    async sendButtons(to, body, buttons) {
      const { sendButtonsMessage } = await import("@/lib/whatsapp/client");
      return sendButtonsMessage(to, body, buttons);
    },
    async renderOffer(vars) {
      const { cms } = await import("@/lib/bot-cms/copy");
      return cms("D_TRIP_OFFER", vars);
    },
    async passengerReputationLine(trip) {
      const { findOrCreatePassenger } = await import("@/lib/supabase/passengers");
      const { getPassengerRatingAggregateSafe, formatPassengerReputationForOffer } = await import(
        "@/lib/reputation"
      );
      const passengerId = trip.passengerId ?? (await findOrCreatePassenger(trip.passengerPhone)).id;
      const aggregate = await getPassengerRatingAggregateSafe(passengerId);
      return formatPassengerReputationForOffer(aggregate);
    },
  };
}
