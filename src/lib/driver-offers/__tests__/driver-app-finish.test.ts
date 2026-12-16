/**
 * Cierre de viaje desde WhatXia Driver (handleDriverAppFinish) sobre la red
 * simulada. Verifica que la app liquida la tarifa con el mismo Tariff Engine
 * que el canal WhatsApp y que un fallo de liquidación no cierra el viaje.
 */
import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { installFakeNetwork, type Row } from "./fake-network";

const IBAGUE_ID = "11111111-1111-1111-1111-111111111111";
const PASTO_ID = "44444444-4444-4444-4444-444444444444";
const TRIP_ID = "22222222-2222-2222-2222-222222222222";
const PASSENGER_PHONE = "573001112233";
const DRIVER = { id: "aaaaaaaa-0000-0000-0000-00000000000a", phone: "573104445566" };
const OTHER_DRIVER_ID = "bbbbbbbb-0000-0000-0000-00000000000b";

function tripRow(overrides: Row = {}): Row {
  return {
    id: TRIP_ID,
    passenger_id: "33333333-3333-3333-3333-333333333333",
    passenger_phone: PASSENGER_PHONE,
    pickup_neighborhood: "La 60",
    status: "IN_PROGRESS",
    driver_id: DRIVER.id,
    driver_phone: DRIVER.phone,
    driver_name: "Conductor 5566",
    eta_minutes: 4,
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
    started_at: new Date(Date.now() - 15 * 60_000).toISOString(),
    finished_at: null,
    currency: "COP",
    city_id: IBAGUE_ID,
    created_at: new Date(Date.now() - 30 * 60_000).toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

function city(id: string, slug: string, name: string): Row {
  return {
    id,
    slug,
    name,
    region: null,
    country_code: "CO",
    center_lat: 4.4389,
    center_lng: -75.2322,
    radius_meters: 15000,
    active: true,
  };
}

const IBAGUE_FARE_RULES: Row = {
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
  city_id: IBAGUE_ID,
  cities: { slug: "ibague", name: "Ibagué", country_code: "CO" },
};

function tables(trip: Row, withFareRules = true): Record<string, Row[]> {
  return {
    cities: [city(IBAGUE_ID, "ibague", "Ibagué"), city(PASTO_ID, "pasto", "Pasto")],
    drivers: [
      {
        id: DRIVER.id,
        phone: DRIVER.phone,
        name: "Conductor 5566",
        plate: "ABC123",
        is_available: false,
        status: "active",
        documents_blocked: false,
        suspended_until: null,
        city_id: IBAGUE_ID,
        cancel_policy_count: 0,
      },
    ],
    passengers: [],
    trips: [trip],
    fare_rules: withFareRules ? [IBAGUE_FARE_RULES] : [],
    holidays: [],
  };
}

let network: ReturnType<typeof installFakeNetwork> | null = null;

afterEach(() => {
  network?.restore();
  network = null;
});

describe("handleDriverAppFinish", () => {
  test("Ibagué: liquida y persiste final_fare antes de COMPLETED", async () => {
    network = installFakeNetwork({ tables: tables(tripRow()) });
    const { handleDriverAppFinish } = await import("@/lib/dispatch");

    const result = await handleDriverAppFinish(DRIVER.id, TRIP_ID);

    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.status, "COMPLETED");
    assert.equal(typeof result.final_fare, "number");
    assert.ok((result.final_fare ?? 0) >= 6500, "respeta la tarifa mínima");

    const stored = network.tables.trips[0];
    assert.equal(stored.status, "COMPLETED");
    assert.equal(stored.final_fare, result.final_fare);
    assert.ok(stored.finished_at, "registra finished_at");

    const driver = network.tables.drivers[0];
    assert.equal(driver.is_available, true, "el conductor queda disponible");
  });

  test("Ciudad NO_FARE (Pasto): completa sin final_fare", async () => {
    network = installFakeNetwork({
      tables: tables(tripRow({ city_id: PASTO_ID }), false),
    });
    const { handleDriverAppFinish } = await import("@/lib/dispatch");

    const result = await handleDriverAppFinish(DRIVER.id, TRIP_ID);

    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.final_fare, null);
    assert.equal(network.tables.trips[0].status, "COMPLETED");
  });

  test("Fallo del Tariff Engine: responde 500 y el viaje sigue IN_PROGRESS", async () => {
    network = installFakeNetwork({ tables: tables(tripRow(), false) });
    const { handleDriverAppFinish } = await import("@/lib/dispatch");

    const result = await handleDriverAppFinish(DRIVER.id, TRIP_ID);

    assert.deepEqual(result, {
      ok: false,
      httpStatus: 500,
      reason: "FINAL_FARE_ERROR",
    });
    assert.equal(network.tables.trips[0].status, "IN_PROGRESS");
    assert.equal(network.tables.trips[0].final_fare, null);
  });

  test("Otro conductor no puede finalizar el viaje", async () => {
    network = installFakeNetwork({ tables: tables(tripRow()) });
    const { handleDriverAppFinish } = await import("@/lib/dispatch");

    const result = await handleDriverAppFinish(OTHER_DRIVER_ID, TRIP_ID);

    assert.deepEqual(result, { ok: false, httpStatus: 403 });
    assert.equal(network.tables.trips[0].status, "IN_PROGRESS");
  });

  test("No permite saltarse etapas: DRIVER_ARRIVED → 409", async () => {
    network = installFakeNetwork({
      tables: tables(tripRow({ status: "DRIVER_ARRIVED", started_at: null })),
    });
    const { handleDriverAppFinish } = await import("@/lib/dispatch");

    const result = await handleDriverAppFinish(DRIVER.id, TRIP_ID);

    assert.deepEqual(result, { ok: false, httpStatus: 409 });
    assert.equal(network.tables.trips[0].status, "DRIVER_ARRIVED");
  });
});
