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

// --- Webhook real de Meta: firma, deduplicación y protección de staging -----

const APP_SECRET = "test-app-secret-no-real";

function webhookPayload(messageId: string, phone: string, buttonId: string) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba-test",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "570000000000", phone_number_id: "000000" },
              contacts: [{ profile: { name: PASSENGER.name }, wa_id: phone }],
              messages: [
                {
                  from: phone,
                  id: messageId,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: "interactive",
                  interactive: { type: "button_reply", button_reply: { id: buttonId, title: "✅ Solicitar" } },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

async function deliver(payload: unknown, options: { sign?: boolean } = {}) {
  const { createHmac } = await import("node:crypto");
  const { NextRequest } = await import("next/server");
  const { POST } = await import("@/app/api/webhook/route");
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.sign !== false) {
    headers["x-hub-signature-256"] = "sha256=" + createHmac("sha256", APP_SECRET).update(body, "utf8").digest("hex");
  }
  const response = await POST(new NextRequest("http://localhost/api/webhook", { method: "POST", body, headers }));
  return response.status;
}

describe("webhook de Meta → despacho", () => {
  const saved = { ...process.env };

  beforeEach(() => {
    network.restore();
    network = installFakeNetwork({ tables: { ...tables(), whatsapp_inbound_messages: [] }, uniqueKeys: { whatsapp_inbound_messages: ["wamid"] } });
    process.env.WHATSAPP_APP_SECRET = APP_SECRET;
    delete process.env.WHATXIA_ENV;
    delete process.env.WHATSAPP_STAGING_ALLOWED_PHONES;
  });

  afterEach(() => {
    for (const key of ["WHATSAPP_APP_SECRET", "WHATXIA_ENV", "WHATSAPP_STAGING_ALLOWED_PHONES", "WHATSAPP_VERIFY_TOKEN"]) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  async function requestButton() {
    const { BOOKING_BUTTON_IDS } = await import("@/lib/booking/flow");
    return BOOKING_BUTTON_IDS.REQUEST_TRIP;
  }

  test("verificación de Meta: devuelve hub.challenge solo con el verify token correcto", async () => {
    process.env.WHATSAPP_VERIFY_TOKEN = "verify-test";
    const { NextRequest } = await import("next/server");
    const { GET } = await import("@/app/api/webhook/route");
    const ok = await GET(new NextRequest("http://localhost/api/webhook?hub.mode=subscribe&hub.verify_token=verify-test&hub.challenge=42"));
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), "42");
    const bad = await GET(new NextRequest("http://localhost/api/webhook?hub.mode=subscribe&hub.verify_token=otro&hub.challenge=42"));
    assert.equal(bad.status, 403);
  });

  test("firma inválida: 401 y no se crea viaje", async () => {
    const status = await deliver(webhookPayload("wamid.A", PASSENGER.phone, await requestButton()), { sign: false });
    assert.equal(status, 401);
    assert.equal(network.tables.trips.length, 0);
  });

  test("mensaje firmado crea un viaje y lo publica; el reintento con el mismo wamid no duplica", async () => {
    const payload = webhookPayload("wamid.B", PASSENGER.phone, await requestButton());
    assert.equal(await deliver(payload), 200);
    assert.equal(network.tables.trips.length, 1);
    assert.equal(network.tables.trips[0].status, "SEARCHING");
    assert.equal(await deliver(payload), 200, "Meta recibe 200 también en el reintento");
    assert.equal(network.tables.trips.length, 1, "el reintento no crea otro viaje");
    assert.equal(network.tables.whatsapp_inbound_messages.length, 1);
  });

  test("dos «Solicitar» simultáneos (wamid distintos) crean un solo viaje", async () => {
    const button = await requestButton();
    const statuses = await Promise.all([
      deliver(webhookPayload("wamid.C1", PASSENGER.phone, button)),
      deliver(webhookPayload("wamid.C2", PASSENGER.phone, button)),
    ]);
    assert.deepEqual(statuses, [200, 200]);
    assert.equal(network.tables.trips.length, 1);
  });

  test("staging sin lista de teléfonos: ignora el mensaje (no responde ni crea viaje)", async () => {
    process.env.WHATXIA_ENV = "staging";
    const sentBefore = network.sent.length;
    assert.equal(await deliver(webhookPayload("wamid.D", PASSENGER.phone, await requestButton())), 200);
    assert.equal(network.tables.trips.length, 0);
    assert.equal(network.sent.length, sentBefore);
  });

  test("staging con el teléfono autorizado: procesa y solo envía a teléfonos autorizados", async () => {
    process.env.WHATXIA_ENV = "staging";
    process.env.WHATSAPP_STAGING_ALLOWED_PHONES = `+${PASSENGER.phone}`;
    assert.equal(await deliver(webhookPayload("wamid.E", PASSENGER.phone, await requestButton())), 200);
    assert.equal(network.tables.trips.length, 1);
    assert.ok(network.sent.every((m) => m.to === PASSENGER.phone), "ningún envío sale a números no autorizados");
  });
});

describe("ofertas solo por WhatXia Driver (DRIVER_OFFERS_WHATSAPP=off)", () => {
  afterEach(() => {
    delete process.env.DRIVER_OFFERS_WHATSAPP;
    delete process.env.DRIVER_WHATSAPP_OPERATIONS;
  });

  test("el pasajero solicita normalmente; ningún conductor recibe la oferta por WhatsApp", async () => {
    process.env.DRIVER_OFFERS_WHATSAPP = "off";
    process.env.DRIVER_WHATSAPP_OPERATIONS = "off";
    const beforeRequest = network.sent.length;
    await passengerRequests();
    assert.equal(trip().status, "SEARCHING", "el viaje se crea y queda buscando conductor");
    const after = network.sent.slice(beforeRequest);
    assert.equal(after.filter((m) => m.to === DRIVER_A.phone || m.to === DRIVER_B.phone).length, 0, "ningún mensaje a conductores");

    // El pasajero puede cancelar por WhatsApp como siempre.
    const { handleIncomingMessage } = await import("@/lib/whatsapp/handler");
    await handleIncomingMessage({ phone: PASSENGER.phone, name: PASSENGER.name, text: "cancelar", button: null, location: null });
    assert.match(String(trip().status), /CANCEL/);
  });
});
