/**
 * Ciclo completo SOLO por WhatsApp, entrando por handleIncomingMessage (la
 * misma función que usa el webhook). Red simulada: PostgREST en memoria y
 * WhatsApp Cloud API falsa. No toca Supabase ni Meta reales.
 *
 * Cada paso usa el botón que el bot envió en el paso anterior, así se
 * comprueba la cadena real de mensajes y no IDs escritos a mano.
 */
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { IncomingMessage } from "@/types";
import { installFakeNetwork, type Row, type SentWhatsApp } from "./fake-network";

const CITY_ID = "11111111-1111-1111-1111-111111111111";
const PASSENGER = { id: "33333333-3333-3333-3333-333333333333", phone: "573001112233", name: "Carolina" };
const DRIVER_A = { id: "aaaaaaaa-0000-0000-0000-00000000000a", phone: "573104445566" };
const DRIVER_B = { id: "bbbbbbbb-0000-0000-0000-00000000000b", phone: "573207778899" };

const PICKUP = { placeId: null, name: "Cra. 5 #60-12", address: "Cra. 5 #60-12", location: { lat: 4.4447, lng: -75.2424 } };
const DROPOFF = { placeId: "place-multicentro", name: "Multicentro", address: "Multicentro, Ibagué", location: { lat: 4.4466, lng: -75.2016 } };

function driverRow(d: { id: string; phone: string }): Row {
  return {
    id: d.id,
    phone: d.phone,
    name: `Conductor ${d.phone.slice(-4)}`,
    full_name: `Conductor ${d.phone.slice(-4)}`,
    preferred_name: null,
    plate: `PLT${d.phone.slice(-3)}`,
    is_available: true,
    status: "active",
    documents_blocked: false,
    suspended_until: null,
    city_id: CITY_ID,
    cancel_policy_count: 0,
  };
}

function tables(): Record<string, Row[]> {
  return {
    cities: [
      {
        id: CITY_ID,
        slug: "ibague",
        name: "Ibagué",
        region: "Tolima",
        country_code: "CO",
        center_lat: 4.4389,
        center_lng: -75.2322,
        radius_meters: 15000,
        active: true,
      },
    ],
    drivers: [driverRow(DRIVER_A), driverRow(DRIVER_B)],
    passengers: [
      {
        id: PASSENGER.id,
        phone: PASSENGER.phone,
        name: PASSENGER.name,
        full_name: "Carolina Pérez",
        preferred_name: PASSENGER.name,
        whatsapp_name: null,
        no_show_count: 0,
        created_at: "2026-01-01T00:00:00Z",
        registered_at: "2026-01-01T00:00:00Z",
        city_id: CITY_ID,
        status: "ACTIVE",
        registration_source: null,
        referred_by_driver_id: null,
      },
    ],
    conversation_sessions: [
      {
        phone: PASSENGER.phone,
        name: PASSENGER.name,
        state: "WAITING_QUOTE_CONFIRM",
        pickup_neighborhood: "La 60",
        driver_name: null,
        driver_draft: null,
        driver_flow_step: null,
        driver_update_category: null,
        driver_update_field: null,
        booking_draft: {
          pickupLabel: PICKUP.name,
          pickupLocation: PICKUP.location,
          pickup: PICKUP,
          dropoff: DROPOFF,
          originCapture: "label_plus_whatsapp_location",
          route: { distanceMeters: 5155, durationSeconds: 831 },
          quote: {
            amount: 12500,
            currency: "COP",
            distanceKm: 5.2,
            durationMin: 14,
            breakdown: {
              flagDrop: 4500,
              distanceComponent: 8000,
              waitComponent: 0,
              officialRaw: 12500,
              officialFare: 12500,
              minimumApplied: false,
              surchargeNight: 0,
              surchargeSundayHoliday: 0,
              surchargeAirport: 0,
              surchargeWhatxia: 0,
            },
          },
        },
      },
    ],
    trips: [],
    trip_driver_exclusions: [],
    passenger_ratings: [],
    fare_rules: [
      {
        id: "fr-1",
        active: true,
        currency: "COP",
        flag_drop: 4500,
        minimum_fare: 6500,
        min_distance_meters: 0,
        increment_meters: 90,
        increment_amount: 100,
        wait_seconds: 60,
        wait_amount: 100,
        time_unit_seconds: 0,
        time_amount: 0,
        wait_speed_threshold_kmh: 5,
        surcharge_night: 0,
        surcharge_sunday_holiday: 0,
        surcharge_airport: 0,
        surcharge_whatxia: 0,
        night_start_hour: 19,
        night_end_hour: 6,
        holiday_dates: [],
        airport_keywords: [],
        airport_center_lat: null,
        airport_center_lng: null,
        airport_radius_meters: null,
        city_id: CITY_ID,
        cities: { slug: "ibague", name: "Ibagué", country_code: "CO" },
      },
    ],
    holidays: [],
  };
}

let network: ReturnType<typeof installFakeNetwork>;

beforeEach(() => {
  network = installFakeNetwork({ tables: tables() });
});

afterEach(() => {
  network.restore();
});

async function press(phone: string, button: string, name = "") {
  const { handleIncomingMessage } = await import("@/lib/whatsapp/handler");
  const message: IncomingMessage = { phone, name, text: null, button, location: null };
  await handleIncomingMessage(message);
}

/** Último botón con ese prefijo enviado a ese teléfono. */
function buttonSentTo(phone: string, prefix: string): string {
  const found = [...network.sent]
    .reverse()
    .flatMap((m: SentWhatsApp) => (m.to === phone ? m.buttonIds : []))
    .find((id) => id.startsWith(`${prefix}:`));
  assert.ok(found, `${phone} debía recibir un botón ${prefix}:…; recibió ${JSON.stringify(sentTo(phone).map((m) => m.buttonIds))}`);
  return found;
}

function sentTo(phone: string): SentWhatsApp[] {
  return network.sent.filter((m) => m.to === phone);
}

function trip(): Row {
  assert.equal(network.tables.trips.length, 1, "debe existir exactamente un viaje");
  return network.tables.trips[0];
}

async function passengerRequests(): Promise<string> {
  const { BOOKING_BUTTON_IDS } = await import("@/lib/booking/flow");
  await press(PASSENGER.phone, BOOKING_BUTTON_IDS.REQUEST_TRIP, PASSENGER.name);
  return String(trip().id);
}

describe("ciclo de movilidad solo por WhatsApp", () => {
  test("solicita → recibe → acepta → llegó → ya voy → inicia → finaliza → califica", async () => {
    // 1. Pasajero solicita (botón "Pedir servicio" de la cotización).
    const tripId = await passengerRequests();
    assert.equal(trip().status, "SEARCHING");

    // 2. Cada conductor recibe su oferta 1:1 por WhatsApp.
    const offerA = buttonSentTo(DRIVER_A.phone, "aceptar_servicio");
    buttonSentTo(DRIVER_B.phone, "aceptar_servicio");
    assert.equal(offerA, `aceptar_servicio:${tripId}`);
    assert.match(sentTo(DRIVER_A.phone).at(-1)!.body, /Nuevo servicio/);

    // 3. Conductor A acepta → viaje asignado y pasajero avisado.
    const beforeAccept = network.sent.length;
    await press(DRIVER_A.phone, offerA);
    assert.equal(trip().driver_phone, DRIVER_A.phone);
    assert.equal(trip().status, "ETA_INFORMED");
    assert.ok(
      network.sent.slice(beforeAccept).some((m) => m.to === PASSENGER.phone),
      "el pasajero recibe la confirmación del vehículo",
    );

    // 4. Conductor llega → pasajero recibe "Ya voy".
    await press(DRIVER_A.phone, buttonSentTo(DRIVER_A.phone, "llegue"));
    assert.equal(trip().status, "DRIVER_ARRIVED");

    // 5. Pasajero confirma que sale.
    await press(PASSENGER.phone, buttonSentTo(PASSENGER.phone, "ya_voy"), PASSENGER.name);

    // 6. Conductor inicia.
    await press(DRIVER_A.phone, buttonSentTo(DRIVER_A.phone, "iniciar_viaje"));
    assert.equal(trip().status, "IN_PROGRESS");

    // 7. Conductor finaliza → tarifa final y solicitud de calificación al pasajero.
    await press(DRIVER_A.phone, buttonSentTo(DRIVER_A.phone, "finalizar_viaje"));
    assert.equal(trip().status, "COMPLETED");
    assert.equal(typeof trip().final_fare, "number");

    // 8. Pasajero califica.
    const ratingButtons = sentTo(PASSENGER.phone)
      .flatMap((m) => m.buttonIds)
      .filter((id) => id.startsWith("rating:"));
    assert.ok(ratingButtons.length > 0, "el pasajero recibe botones de calificación");
    await press(PASSENGER.phone, ratingButtons[0], PASSENGER.name);
    assert.notEqual(trip().rating, null, "la calificación queda guardada en el viaje");
  });

  test("rechazo: el viaje sigue disponible y el otro conductor puede tomarlo", async () => {
    const tripId = await passengerRequests();
    await press(DRIVER_A.phone, `rechazar_servicio:${tripId}`);
    assert.equal(trip().status, "SEARCHING");
    assert.ok(!trip().driver_phone, "nadie lo tiene asignado");

    await press(DRIVER_B.phone, buttonSentTo(DRIVER_B.phone, "aceptar_servicio"));
    assert.equal(trip().driver_phone, DRIVER_B.phone);
  });

  test("asignación atómica: dos aceptaciones simultáneas, un solo ganador", async () => {
    const tripId = await passengerRequests();
    await Promise.all([
      press(DRIVER_A.phone, `aceptar_servicio:${tripId}`),
      press(DRIVER_B.phone, `aceptar_servicio:${tripId}`),
    ]);
    const winner = trip().driver_phone;
    assert.ok(winner === DRIVER_A.phone || winner === DRIVER_B.phone);
    const assignPatches = network.mutations.filter(
      (m) => m.method === "PATCH" && m.table === "trips" && (m.body as Row).driver_phone,
    );
    assert.ok(assignPatches.every((m) => m.query.includes("status=eq.SEARCHING")), "la asignación es condicional a SEARCHING");
  });

  test("el pasajero cancela por WhatsApp mientras busca conductor", async () => {
    const tripId = await passengerRequests();
    const cancel = [...sentTo(PASSENGER.phone)].flatMap((m) => m.buttonIds).find((id) => id.endsWith(`:${tripId}`) && id.startsWith("cancel"));
    if (cancel) {
      await press(PASSENGER.phone, cancel, PASSENGER.name);
    } else {
      const { handleIncomingMessage } = await import("@/lib/whatsapp/handler");
      await handleIncomingMessage({ phone: PASSENGER.phone, name: PASSENGER.name, text: "cancelar", button: null, location: null });
    }
    assert.match(String(trip().status), /CANCEL/);
  });

  test("el conductor cancela por WhatsApp después de aceptar y el viaje se reofrece", async () => {
    const tripId = await passengerRequests();
    await press(DRIVER_A.phone, `aceptar_servicio:${tripId}`);
    await press(DRIVER_A.phone, buttonSentTo(DRIVER_A.phone, "cancel_servicio"));
    const causal = buttonSentTo(DRIVER_A.phone, "cancel_causal");
    const beforeCancel = network.sent.length;
    await press(DRIVER_A.phone, causal);
    assert.notEqual(trip().driver_phone, DRIVER_A.phone, "el conductor queda liberado");
    const reoffers = network.sent.slice(beforeCancel).filter((m) => m.buttonIds.includes(`aceptar_servicio:${tripId}`));
    assert.ok(reoffers.every((m) => m.to !== DRIVER_A.phone), "no se le reofrece al que canceló");
  });
});
