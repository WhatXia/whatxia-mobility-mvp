/**
 * Cableado real de src/lib/dispatch.ts sobre una red simulada
 * (PostgREST en memoria + WhatsApp Cloud API falsa). Sin base ni Meta reales.
 *
 * Cubre la reconexión: oferta por WhatsApp → aceptación por WhatsApp → aviso
 * al pasajero. El ciclo completo está en whatsapp-cycle.test.ts.
 */
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { installFakeNetwork, type Row } from "./fake-network";

const CITY_ID = "11111111-1111-1111-1111-111111111111";
const TRIP_ID = "22222222-2222-2222-2222-222222222222";
const PASSENGER_PHONE = "573001112233";
const DRIVER_A = { id: "aaaaaaaa-0000-0000-0000-00000000000a", phone: "573104445566" };
const DRIVER_B = { id: "bbbbbbbb-0000-0000-0000-00000000000b", phone: "573207778899" };
const DRIVER_C = { id: "cccccccc-0000-0000-0000-00000000000c", phone: "573151234567" };
const DRIVER_OFF = { id: "dddddddd-0000-0000-0000-00000000000d", phone: "573169990000" };
const DRIVER_IS_PASSENGER = { id: "eeeeeeee-0000-0000-0000-00000000000e", phone: PASSENGER_PHONE };

function driverRow(d: { id: string; phone: string }, overrides: Row = {}): Row {
  return {
    id: d.id,
    phone: d.phone,
    name: `Conductor ${d.phone.slice(-4)}`,
    full_name: null,
    preferred_name: null,
    plate: `PLT${d.phone.slice(-3)}`,
    is_available: true,
    status: "active",
    documents_blocked: false,
    suspended_until: null,
    city_id: CITY_ID,
    cancel_policy_count: 0,
    ...overrides,
  };
}

function tripRow(overrides: Row = {}): Row {
  return {
    id: TRIP_ID,
    passenger_id: "33333333-3333-3333-3333-333333333333",
    passenger_phone: PASSENGER_PHONE,
    pickup_neighborhood: "La 60",
    status: "SEARCHING",
    driver_id: null,
    driver_phone: null,
    driver_name: null,
    eta_minutes: null,
    rating: null,
    search_deadline_at: null,
    continue_deadline_at: null,
    search_awaiting_continue: false,
    search_reminder_count: 0,
    pickup_lat: 4.4447,
    pickup_lng: -75.2424,
    pickup_place_id: null,
    pickup_label: "Cra. 5 #60-12",
    dropoff_lat: 4.4466,
    dropoff_lng: -75.2016,
    dropoff_place_id: null,
    dropoff_label: "Multicentro",
    distance_meters: 5155,
    duration_seconds: 831,
    quoted_fare: 12500,
    final_fare: null,
    wait_seconds: null,
    started_at: null,
    finished_at: null,
    currency: "COP",
    city_id: CITY_ID,
    created_at: new Date(Date.now() - 20_000).toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

function baseTables(trip: Row = tripRow()): Record<string, Row[]> {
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
      driverRow(DRIVER_A),
      driverRow(DRIVER_B),
      driverRow(DRIVER_C),
      driverRow(DRIVER_OFF, { is_available: false }),
      driverRow(DRIVER_IS_PASSENGER),
    ],
    passengers: [
      {
        id: trip.passenger_id,
        phone: PASSENGER_PHONE,
        name: "Carolina",
        full_name: "Carolina Pérez",
        preferred_name: "Carolina",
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
    trips: [trip],
    trip_driver_exclusions: [{ trip_id: TRIP_ID, driver_id: DRIVER_B.id, created_at: "2026-12-08T00:00:00Z" }],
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

afterEach(() => {
  network?.restore();
  delete process.env.DRIVER_OFFERS_WHATSAPP;
});

describe("oferta por WhatsApp reconectada", () => {
  beforeEach(() => {
    network = installFakeNetwork({ tables: baseTables() });
  });

  test("republicar envía la oferta solo a conductores elegibles, con botones que el handler entiende", async () => {
    const { republishTripToDrivers, parseDriverButton } = await import("@/lib/dispatch");
    await republishTripToDrivers(TRIP_ID);

    const offers = network.sent.filter((m) => m.body.includes("Nuevo servicio"));
    const recipients = offers.map((m) => m.to).sort();
    assert.deepEqual(recipients, [DRIVER_A.phone, DRIVER_C.phone].sort(), "A y C sí; B excluido, no disponible y el propio pasajero no");

    for (const offer of offers) {
      assert.match(offer.body, /Multicentro/);
      assert.match(offer.body, /\$12\.500 - \$15\.500/);
      assert.deepEqual(offer.buttonIds, [`aceptar_servicio:${TRIP_ID}`, `rechazar_servicio:${TRIP_ID}`]);
      assert.deepEqual(parseDriverButton(offer.buttonIds[0]), { action: "accept", tripId: TRIP_ID });
      assert.deepEqual(parseDriverButton(offer.buttonIds[1]), { action: "reject", tripId: TRIP_ID });
    }
  });

  test("con DRIVER_OFFERS_WHATSAPP=off no se envía nada por WhatsApp", async () => {
    process.env.DRIVER_OFFERS_WHATSAPP = "off";
    const { republishTripToDrivers } = await import("@/lib/dispatch");
    await republishTripToDrivers(TRIP_ID);
    assert.equal(network.sent.length, 0);
  });
});

describe("la reputación no bloquea la oferta", () => {
  test("passenger_ratings con error: la oferta sale igual", async () => {
    network = installFakeNetwork({ tables: baseTables(), failingTables: ["passenger_ratings"] });
    const { republishTripToDrivers } = await import("@/lib/dispatch");
    await republishTripToDrivers(TRIP_ID);
    assert.equal(network.sent.filter((m) => m.body.includes("Nuevo servicio")).length, 2);
  });
});

describe("aceptación y aviso al pasajero", () => {
  beforeEach(() => {
    network = installFakeNetwork({ tables: baseTables() });
  });

  test("aceptar por WhatsApp asigna, avisa al pasajero y al conductor", async () => {
    const { handleDriverAccept } = await import("@/lib/dispatch");
    await handleDriverAccept(DRIVER_A.phone, TRIP_ID);

    const trip = network.tables.trips[0];
    assert.equal(trip.driver_phone, DRIVER_A.phone);
    assert.equal(trip.status, "ETA_INFORMED");
    const toPassenger = network.sent.filter((m) => m.to === PASSENGER_PHONE);
    const toDriver = network.sent.filter((m) => m.to === DRIVER_A.phone);
    assert.ok(toPassenger.length >= 1, "el pasajero recibe la confirmación del vehículo");
    assert.ok(toDriver.some((m) => m.buttonIds.some((id) => id.startsWith("llegue:"))), "el conductor recibe el botón Llegué");
  });
});
