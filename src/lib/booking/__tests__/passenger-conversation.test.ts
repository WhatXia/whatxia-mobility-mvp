/**
 * Conversación de solicitud del pasajero por WhatsApp, entrando por
 * handleIncomingMessage (la función del webhook). Red simulada: Supabase en
 * memoria, WhatsApp falso y Google Places/Routes simulados. Sin costos reales.
 */
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { IncomingMessage } from "@/types";
import {
  installFakeNetwork,
  type FakePlace,
  type Row,
  type SentWhatsApp,
} from "@/lib/driver-offers/__tests__/fake-network";

const CITY_ID = "11111111-1111-1111-1111-111111111111";
const PASSENGER = { id: "33333333-3333-3333-3333-333333333333", phone: "573001112233", name: "Carolina" };
const DRIVER = { id: "aaaaaaaa-0000-0000-0000-00000000000a", phone: "573104445566" };
const HOME_GPS = { lat: 4.4447, lng: -75.2424 };

const WELCOME = "¡Hola! Bienvenido a WhatXia. ¿A dónde vamos hoy?";
const ASK_PICKUP = "¡Perfecto! ¿Desde dónde te recogemos? Puedes compartir tu ubicación actual.";

const PLACES: Record<string, FakePlace> = {
  multicentro: { name: "Multicentro", address: "Multicentro, Ibagué", lat: 4.4466, lng: -75.2016 },
  aeropuerto: { name: "Aeropuerto Perales", address: "Aeropuerto Perales, Ibagué", lat: 4.4216, lng: -75.1333 },
  "calle 60": { name: "Calle 60", address: "Calle 60, Ibagué", lat: 4.4447, lng: -75.2424 },
  "la 60": { name: "La 60", address: "Calle 60, Ibagué", lat: 4.4447, lng: -75.2424 },
};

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
    drivers: [
      {
        id: DRIVER.id,
        phone: DRIVER.phone,
        name: "Conductor",
        full_name: "Conductor",
        preferred_name: null,
        plate: "PLT566",
        is_available: true,
        status: "active",
        documents_blocked: false,
        suspended_until: null,
        city_id: CITY_ID,
        cancel_policy_count: 0,
      },
    ],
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
    conversation_sessions: [],
    trips: [],
    route_favorites: [],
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
  network = installFakeNetwork({ tables: tables(), places: PLACES });
});

afterEach(() => {
  network.restore();
});

async function send(partial: Partial<IncomingMessage>, phone = PASSENGER.phone): Promise<SentWhatsApp[]> {
  const { handleIncomingMessage } = await import("@/lib/whatsapp/handler");
  const before = network.sent.length;
  await handleIncomingMessage({
    phone,
    name: PASSENGER.name,
    text: null,
    button: null,
    location: null,
    ...partial,
  });
  return network.sent.slice(before).filter((m) => m.to === phone);
}

const say = (text: string, phone?: string) => send({ text }, phone);
const shareLocation = () => send({ location: { ...HOME_GPS, name: null, address: null } as IncomingMessage["location"] });

function session(): Row | undefined {
  return network.tables.conversation_sessions.find((s) => s.phone === PASSENGER.phone);
}

function isQuote(m: SentWhatsApp): boolean {
  return m.buttonIds.includes("booking_request_trip");
}

describe("mensaje inicial", () => {
  for (const greeting of ["Hola", "Buenas tardes", "Hola, buenas noches!", "Hola, ¿cómo estás?"]) {
    test(`"${greeting}" → bienvenida y pregunta el destino`, async () => {
      const replies = await say(greeting);
      assert.equal(replies.length, 1, "un solo mensaje");
      assert.equal(replies[0].body, WELCOME);
      assert.equal(replies[0].type, "text", "mensaje de texto");
      assert.deepEqual(replies[0].buttonIds, [], "sin botones");
      assert.equal(session()?.state, "WAITING_DROPOFF_TEXT");
    });
  }

  test('"Necesito un taxi" → bienvenida (no hay datos del viaje)', async () => {
    const replies = await say("Necesito un taxi");
    assert.equal(replies.length, 1);
    assert.equal(replies[0].body, WELCOME);
  });

  test("un texto sin intención clara también abre la solicitud", async () => {
    const replies = await say("¿Cuánto cuesta la gasolina?");
    assert.equal(replies.length, 1);
    assert.equal(replies[0].body, WELCOME);
  });

  test("conductores registrados siguen con su flujo (no reciben la bienvenida de pasajero)", async () => {
    const replies = await say("¿Cuánto cuesta la gasolina?", DRIVER.phone);
    assert.ok(replies.every((m) => m.body !== WELCOME));
  });
});

describe("regla 2: destino sin origen", () => {
  test('"Voy para Multicentro" → pide solo la recogida; con la ubicación cotiza', async () => {
    const first = await say("Voy para Multicentro");
    assert.equal(first.length, 1);
    assert.equal(first[0].body, ASK_PICKUP);
    assert.equal(first[0].type, "location_request_message", "con botón para compartir ubicación");

    const second = await shareLocation();
    assert.ok(second.some(isQuote), "cotización con Solicitar/Cancelar");
    assert.ok(second.every((m) => !/destino/i.test(m.body) || isQuote(m)), "no vuelve a pedir el destino");
    assert.equal(session()?.state, "WAITING_QUOTE_CONFIRM");
  });

  test("saludo y luego el destino escrito", async () => {
    await say("Hola");
    const second = await say("Multicentro");
    assert.equal(second.length, 1);
    assert.equal(second[0].body, ASK_PICKUP);
    const third = await shareLocation();
    assert.ok(third.some(isQuote));
  });

  test("tras pedir la recogida, el origen escrito también cotiza sin más preguntas", async () => {
    await say("Voy para Multicentro");
    const second = await say("Estoy en la calle 60");
    assert.ok(second.some(isQuote), JSON.stringify(second.map((m) => m.body)));
  });
});

describe("regla 3: origen sin destino", () => {
  test('"Estoy en la 60" → pregunta solo el destino; con el destino cotiza', async () => {
    const first = await say("Estoy en la 60");
    assert.equal(first.length, 1);
    assert.match(first[0].body, /destino/i);
    assert.doesNotMatch(first[0].body, /recog/i, "no pregunta de nuevo la recogida");

    const second = await say("Multicentro");
    assert.ok(second.some(isQuote), JSON.stringify(second.map((m) => m.body)));
  });
});

describe("regla 4: origen y destino en el mismo mensaje", () => {
  test("cotiza directamente, sin preguntas adicionales", async () => {
    const replies = await say("Necesito un taxi desde la calle 60 hasta el aeropuerto");
    assert.equal(replies.length, 1, JSON.stringify(replies.map((m) => m.body)));
    assert.ok(isQuote(replies[0]));
    assert.match(replies[0].body, /Aeropuerto Perales/);
  });

  test("si no se pueden ubicar con seguridad, pide la ubicación de recogida (no se queda trabado)", async () => {
    const replies = await say("desde Barrio Inexistente hasta Lugar Desconocido");
    assert.equal(replies.length, 1);
    assert.equal(replies[0].type, "location_request_message");
    assert.equal(session()?.state, "WAITING_PICKUP_LOCATION");
  });
});

describe("regla 5: ubicación compartida = origen", () => {
  test("saludo, ubicación y destino → cotiza", async () => {
    await say("Hola");
    const second = await shareLocation();
    assert.equal(second.length, 1);
    assert.match(second[0].body, /destino/i, "pide solo el destino");
    const third = await say("Multicentro");
    assert.ok(third.some(isQuote));
  });
});

describe("confirmación y flujo posterior", () => {
  test("Solicitar en la cotización crea el viaje y lo ofrece al conductor", async () => {
    await say("Necesito un taxi desde la calle 60 hasta Multicentro");
    await send({ button: "booking_request_trip" });
    assert.equal(network.tables.trips.length, 1);
    assert.equal(network.tables.trips[0].status, "SEARCHING");
    assert.ok(network.sent.some((m) => m.to === DRIVER.phone && m.buttonIds.some((id) => id.startsWith("aceptar_servicio:"))));
  });

  test("el botón Solicitar servicio de otros menús sigue funcionando", async () => {
    const replies = await send({ button: "solicitar_servicio" });
    assert.equal(replies.length, 1);
    assert.match(replies[0].body, /A dónde vamos/);
  });
});

describe("caso reportado: pasajero con favorito «Casa» y conversación cerrada hace 1 hora", () => {
  beforeEach(() => {
    network.restore();
    const data = tables();
    data.route_favorites = [
      {
        id: "fav-casa",
        passenger_id: PASSENGER.id,
        name: "Casa",
        pickup_lat: HOME_GPS.lat,
        pickup_lng: HOME_GPS.lng,
        pickup_label: "Casa",
        pickup_place_id: null,
        dropoff_lat: 4.4466,
        dropoff_lng: -75.2016,
        dropoff_label: "Multicentro",
        dropoff_place_id: null,
        trip_id: null,
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
      },
    ];
    data.conversation_tunnels = [
      {
        id: "tunnel-1",
        trip_id: "99999999-9999-9999-9999-999999999999",
        passenger_phone: PASSENGER.phone,
        driver_phone: DRIVER.phone,
        status: "closed",
        opened_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
        closes_at: null,
        closed_at: new Date(Date.now() - 3600_000).toISOString(),
        created_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
      },
    ];
    network = installFakeNetwork({ tables: data, places: PLACES });
  });

  test("«Hola» → saludo personalizado sin botones (ni «Solicitar servicio» ni «Casa»)", async () => {
    const replies = await say("Hola");
    assert.equal(replies.length, 1);
    assert.match(replies[0].body, /Carolina/);
    assert.match(replies[0].body, /A dónde vamos hoy/);
    assert.equal(replies[0].type, "text");
    assert.deepEqual(replies[0].buttonIds, []);
  });

  test("después del saludo, el destino se procesa (no responde «canal no disponible»)", async () => {
    await say("Hola");
    const replies = await say("Multicentro");
    assert.equal(replies.length, 1);
    assert.equal(replies[0].body, ASK_PICKUP);
    assert.ok(replies.every((m) => !/canal de comunicación/i.test(m.body)));
  });
});
