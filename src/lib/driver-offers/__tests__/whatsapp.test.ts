import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type { Trip } from "@/lib/trips";
import {
  isWhatsAppDriverOffersEnabled,
  offerButtons,
  offerTemplateVars,
  sendWhatsAppTripOffers,
  type WhatsAppOfferDeps,
} from "../whatsapp";

const trip = {
  id: "trip-123",
  passengerId: "p-1",
  passengerPhone: "573001112233",
  pickupNeighborhood: "La 60",
  pickupLabel: "Cra. 5 #60-12",
  dropoffLabel: "Multicentro",
  quotedFare: 12500,
} as Trip;

const drivers = [
  { id: "d-a", phone: "573104445566" },
  { id: "d-b", phone: "573207778899" },
];

function deps(overrides: Partial<WhatsAppOfferDeps> = {}) {
  const calls: { to: string; body: string; buttons: { id: string; title: string }[] }[] = [];
  const value: WhatsAppOfferDeps = {
    async sendButtons(to, body, buttons) {
      calls.push({ to, body, buttons });
    },
    async renderOffer(vars) {
      return `Oferta ${vars.pickup} → ${vars.dropoff} ${vars.min}-${vars.max} ${vars.passenger_line}`;
    },
    async passengerReputationLine() {
      return "⭐ 4.9";
    },
    ...overrides,
  };
  return { value, calls };
}

describe("interruptor DRIVER_OFFERS_WHATSAPP", () => {
  test("activo por defecto y con valores distintos de apagado", () => {
    assert.equal(isWhatsAppDriverOffersEnabled({}), true);
    assert.equal(isWhatsAppDriverOffersEnabled({ DRIVER_OFFERS_WHATSAPP: "on" }), true);
    assert.equal(isWhatsAppDriverOffersEnabled({ DRIVER_OFFERS_WHATSAPP: "" }), true);
  });

  test("off, false, 0 y no lo desactivan", () => {
    for (const value of ["off", "OFF", "false", "0", "no", " off "]) {
      assert.equal(isWhatsAppDriverOffersEnabled({ DRIVER_OFFERS_WHATSAPP: value }), false, value);
    }
  });
});

describe("contenido de la oferta", () => {
  test("variables de D_TRIP_OFFER iguales a las de antes de 4d5edc0", () => {
    const vars = offerTemplateVars(trip, "⭐ 4.9");
    assert.equal(vars.dropoff, "Multicentro");
    assert.equal(vars.min, "$12.500");
    assert.equal(vars.max, "$15.500");
    assert.equal(vars.passenger_line, "⭐ 4.9");
    assert.equal(vars.tripId, "trip-123");
    assert.ok(vars.pickup.length > 0);
  });

  test("sin tarifa cotizada: guiones; sin destino: por confirmar", () => {
    const vars = offerTemplateVars({ ...trip, quotedFare: null, dropoffLabel: null } as Trip, "");
    assert.equal(vars.min, "—");
    assert.equal(vars.max, "—");
    assert.equal(vars.dropoff, "Por confirmar");
  });

  test("botones aceptar/rechazar con el id del viaje", () => {
    assert.deepEqual(
      offerButtons("trip-123").map((b) => b.id),
      ["aceptar_servicio:trip-123", "rechazar_servicio:trip-123"],
    );
  });
});

describe("sendWhatsAppTripOffers", () => {
  test("envía una oferta 1:1 a cada conductor elegible", async () => {
    const { value, calls } = deps();
    const result = await sendWhatsAppTripOffers(trip, drivers, value, {});
    assert.deepEqual(result.sent, drivers.map((d) => d.phone));
    assert.deepEqual(calls.map((c) => c.to), drivers.map((d) => d.phone));
    assert.match(calls[0].body, /Multicentro/);
    assert.match(calls[0].body, /⭐ 4.9/);
  });

  test("interruptor apagado: no envía nada", async () => {
    const { value, calls } = deps();
    const result = await sendWhatsAppTripOffers(trip, drivers, value, { DRIVER_OFFERS_WHATSAPP: "off" });
    assert.equal(result.enabled, false);
    assert.equal(calls.length, 0);
  });

  test("si falla la reputación, la oferta sale igual sin esa línea", async () => {
    const { value, calls } = deps({
      async passengerReputationLine() {
        throw new Error("passenger_ratings no existe");
      },
    });
    const result = await sendWhatsAppTripOffers(trip, drivers, value, {});
    assert.equal(result.sent.length, 2);
    assert.doesNotMatch(calls[0].body, /⭐/);
  });

  test("un envío fallido no impide los demás y nunca lanza", async () => {
    const { value } = deps({
      async sendButtons(to) {
        if (to === drivers[0].phone) throw new Error("Meta 131026");
      },
    });
    const result = await sendWhatsAppTripOffers(trip, drivers, value, {});
    assert.deepEqual(result.sent, [drivers[1].phone]);
    assert.equal(result.failed[0].phone, drivers[0].phone);
  });

  test("si no se puede armar el texto, no envía y reporta el fallo", async () => {
    const { value, calls } = deps({
      async renderOffer() {
        throw new Error("cms caído");
      },
    });
    const result = await sendWhatsAppTripOffers(trip, drivers, value, {});
    assert.equal(calls.length, 0);
    assert.equal(result.failed.length, 2);
  });

  test("sin conductores: no envía", async () => {
    const { value, calls } = deps();
    const result = await sendWhatsAppTripOffers(trip, [], value, {});
    assert.equal(calls.length, 0);
    assert.equal(result.enabled, true);
  });
});
