/**
 * API de WhatXia Driver (login, perfil, disponibilidad, ubicación, ganancias)
 * sobre la red simulada. Sin base ni Meta reales.
 */
import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  installFakeNetwork,
  type Row,
} from "@/lib/driver-offers/__tests__/fake-network";
import { hashPassword } from "@/lib/driver-password";
import { periodRange } from "@/lib/driver-app/periods";
import { documentState, driverAccess } from "@/lib/driver-app/views";
import { haversineMeters } from "@/lib/driver-app/geo";
import type { DriverRow } from "@/lib/supabase/drivers";

const DRIVER_ID = "aaaaaaaa-0000-0000-0000-00000000000a";
const PASSWORD = "clave-segura-123";

async function driverRow(overrides: Row = {}): Promise<Row> {
  return {
    id: DRIVER_ID,
    phone: "573104445566",
    name: "Pedro",
    full_name: "Pedro Gómez",
    preferred_name: "Pedro",
    plate: "WXA123",
    document_id: "1110222333",
    email: null,
    address: null,
    city: "Ibagué",
    vehicle_brand: "Hyundai",
    vehicle_model: "Atos",
    vehicle_color: "Amarillo",
    vehicle_year: 2015,
    soat_expires_at: "2099-01-01",
    techno_expires_at: "2099-01-01",
    license_expires_at: "2099-01-01",
    operation_expires_at: "2099-01-01",
    is_available: false,
    status: "active",
    documents_blocked: false,
    documents_blocked_reason: null,
    suspended_until: null,
    city_id: null,
    cancel_policy_count: 0,
    password_hash: await hashPassword(PASSWORD),
    referral_code: "DRV-ABCDE",
    created_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function completedTrip(id: string, finishedAt: string, overrides: Row = {}): Row {
  return {
    id,
    passenger_id: null,
    passenger_phone: "573001112233",
    pickup_neighborhood: "La 60",
    status: "COMPLETED",
    driver_id: DRIVER_ID,
    driver_phone: "573104445566",
    driver_name: "Pedro",
    eta_minutes: 4,
    rating: null,
    search_deadline_at: null,
    continue_deadline_at: null,
    search_awaiting_continue: false,
    search_reminder_count: 0,
    pickup_lat: 4.44,
    pickup_lng: -75.24,
    pickup_place_id: null,
    pickup_label: "Cra. 5 #60-12",
    dropoff_lat: 4.45,
    dropoff_lng: -75.2,
    dropoff_place_id: null,
    dropoff_label: "Multicentro",
    distance_meters: 5000,
    duration_seconds: 800,
    quoted_fare: 10000,
    final_fare: 11000,
    wait_seconds: 0,
    started_at: finishedAt,
    finished_at: finishedAt,
    currency: "COP",
    city_id: null,
    created_at: finishedAt,
    ...overrides,
  };
}

let network: ReturnType<typeof installFakeNetwork> | null = null;
afterEach(() => {
  network?.restore();
  network = null;
});

describe("funciones puras", () => {
  test("periodRange usa la hora de Colombia y semana desde el lunes", () => {
    // 2026-12-16 02:00 UTC = 2026-12-15 21:00 en Bogotá (martes)
    const now = new Date("2026-12-16T02:00:00Z");
    const day = periodRange("day", now);
    assert.equal(day.from.toISOString(), "2026-12-15T05:00:00.000Z");
    assert.equal(day.to.toISOString(), "2026-12-16T05:00:00.000Z");
    const week = periodRange("week", now);
    assert.equal(week.from.toISOString(), "2026-12-14T05:00:00.000Z");
    const month = periodRange("month", now);
    assert.equal(month.from.toISOString(), "2026-12-01T05:00:00.000Z");
    assert.equal(month.to.toISOString(), "2027-01-01T05:00:00.000Z");
  });

  test("documentState: vencido, por vencer, vigente, faltante", () => {
    const now = new Date("2026-12-16T12:00:00Z");
    assert.equal(documentState("2026-12-01", now), "expired");
    assert.equal(documentState("2026-12-20", now), "expiring");
    assert.equal(documentState("2027-06-01", now), "valid");
    assert.equal(documentState(null, now), "missing");
  });

  test("driverAccess bloquea por documentos y suspensión vigente", async () => {
    const base = (await driverRow()) as unknown as DriverRow;
    assert.equal(driverAccess(base).can_go_online, true);
    assert.equal(
      driverAccess({ ...base, documents_blocked: true }).state,
      "DOCUMENTS_BLOCKED",
    );
    assert.equal(
      driverAccess({ ...base, suspended_until: "2099-01-01T00:00:00Z" }).state,
      "SUSPENDED",
    );
    assert.equal(
      driverAccess({ ...base, suspended_until: "2000-01-01T00:00:00Z" }).state,
      "ACTIVE",
    );
    assert.equal(driverAccess({ ...base, status: "inactive" }).state, "INACTIVE");
  });

  test("haversine Ibagué: ~1.1 km por 0.01° de latitud", () => {
    const d = haversineMeters({ lat: 4.44, lng: -75.24 }, { lat: 4.45, lng: -75.24 });
    assert.ok(d > 1100 && d < 1120, `distancia ${d}`);
  });
});

describe("login", () => {
  test("contraseña correcta → token con caducidad y perfil sin secretos", async () => {
    network = installFakeNetwork({
      tables: { drivers: [await driverRow()], driver_auth_sessions: [], driver_app_auth_events: [] },
    });
    const { loginDriverApp } = await import("@/lib/driver-app/auth");
    const result = await loginDriverApp({ documentId: "1.110.222.333", password: PASSWORD });

    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.ok(result.token.length >= 40);
    const session = network.tables.driver_auth_sessions[0];
    assert.notEqual(session.token_hash, result.token, "no guarda el token en claro");
    assert.equal(session.whatsapp_authenticated, false, "no enciende la sesión del bot");
    assert.ok(session.app_token_expires_at);
    assert.equal(network.tables.driver_app_auth_events[0].event, "login_ok");
    assert.equal(
      JSON.stringify(network.tables.driver_app_auth_events).includes("1110222333"),
      false,
      "no guarda la cédula en claro",
    );
  });

  test("contraseña incorrecta → 401 y queda registrado", async () => {
    network = installFakeNetwork({
      tables: { drivers: [await driverRow()], driver_auth_sessions: [], driver_app_auth_events: [] },
    });
    const { loginDriverApp } = await import("@/lib/driver-app/auth");
    const result = await loginDriverApp({ documentId: "1110222333", password: "otra" });
    assert.deepEqual(result, { ok: false, httpStatus: 401, reason: "INVALID_CREDENTIALS" });
    assert.equal(network.tables.driver_auth_sessions.length, 0);
    assert.equal(network.tables.driver_app_auth_events[0].event, "login_fail");
  });

  test("5 fallos en 15 min → 429 aunque la contraseña sea correcta", async () => {
    network = installFakeNetwork({
      tables: { drivers: [await driverRow()], driver_auth_sessions: [], driver_app_auth_events: [] },
    });
    const { loginDriverApp } = await import("@/lib/driver-app/auth");
    for (let i = 0; i < 5; i += 1) {
      await loginDriverApp({ documentId: "1110222333", password: "mala" });
    }
    const result = await loginDriverApp({ documentId: "1110222333", password: PASSWORD });
    assert.deepEqual(result, { ok: false, httpStatus: 429, reason: "TOO_MANY_ATTEMPTS" });
  });

  test("sin contraseña creada en el bot → 409 PASSWORD_NOT_SET", async () => {
    network = installFakeNetwork({
      tables: {
        drivers: [await driverRow({ password_hash: null })],
        driver_auth_sessions: [],
        driver_app_auth_events: [],
      },
    });
    const { loginDriverApp } = await import("@/lib/driver-app/auth");
    const result = await loginDriverApp({ documentId: "1110222333", password: "x" });
    assert.deepEqual(result, { ok: false, httpStatus: 409, reason: "PASSWORD_NOT_SET" });
  });

  test("conductor inactivo → 403", async () => {
    network = installFakeNetwork({
      tables: {
        drivers: [await driverRow({ status: "inactive" })],
        driver_auth_sessions: [],
        driver_app_auth_events: [],
      },
    });
    const { loginDriverApp } = await import("@/lib/driver-app/auth");
    const result = await loginDriverApp({ documentId: "1110222333", password: PASSWORD });
    assert.deepEqual(result, { ok: false, httpStatus: 403, reason: "DRIVER_INACTIVE" });
  });

  test("token vencido → 401 en authenticateDriverAppBearer", async () => {
    network = installFakeNetwork({
      tables: { drivers: [await driverRow()], driver_auth_sessions: [], driver_app_auth_events: [] },
    });
    const { loginDriverApp } = await import("@/lib/driver-app/auth");
    const { authenticateDriverAppBearer } = await import("@/lib/driver-auth-session");
    const login = await loginDriverApp({ documentId: "1110222333", password: PASSWORD });
    assert.equal(login.ok, true);
    if (!login.ok) return;

    const ok = await authenticateDriverAppBearer(`Bearer ${login.token}`);
    assert.equal(ok.ok, true);

    network.tables.driver_auth_sessions[0].app_token_expires_at = "2000-01-01T00:00:00Z";
    const expired = await authenticateDriverAppBearer(`Bearer ${login.token}`);
    assert.deepEqual(expired, { ok: false, status: 401 });
  });
});

describe("operación", () => {
  test("no se conecta con documentos bloqueados", async () => {
    network = installFakeNetwork({
      tables: { drivers: [await driverRow({ documents_blocked: true })], trips: [] },
    });
    const { setDriverAppAvailability } = await import("@/lib/driver-app/service");
    const driver = network.tables.drivers[0] as unknown as DriverRow;
    const result = await setDriverAppAvailability(driver, true);
    assert.equal(result.ok, false);
    assert.equal(network.tables.drivers[0].is_available, false);
  });

  test("no se conecta con un viaje activo pendiente", async () => {
    network = installFakeNetwork({
      tables: {
        drivers: [await driverRow()],
        trips: [completedTrip("t-active", new Date().toISOString(), { status: "IN_PROGRESS" })],
      },
    });
    const { setDriverAppAvailability } = await import("@/lib/driver-app/service");
    const driver = network.tables.drivers[0] as unknown as DriverRow;
    const result = await setDriverAppAvailability(driver, true);
    assert.deepEqual(result, { ok: false, httpStatus: 409, reason: "ACTIVE_TRIP" });
  });

  test("ubicación: guarda punto válido, rechaza coordenadas inválidas, ignora puntos viejos", async () => {
    network = installFakeNetwork({ tables: { drivers: [await driverRow()] } });
    const { updateDriverAppLocation } = await import("@/lib/driver-app/service");

    assert.deepEqual(
      await updateDriverAppLocation(DRIVER_ID, { lat: 0, lng: 0 }),
      { ok: false, httpStatus: 400, reason: "INVALID_LOCATION" },
    );

    const stale = await updateDriverAppLocation(DRIVER_ID, {
      lat: 4.44,
      lng: -75.24,
      recorded_at: new Date(Date.now() - 30 * 60_000).toISOString(),
    });
    assert.deepEqual(stale, { ok: true, stored: false });

    const fresh = await updateDriverAppLocation(DRIVER_ID, {
      lat: 4.4447,
      lng: -75.2424,
      accuracy_m: 8,
    });
    assert.deepEqual(fresh, { ok: true, stored: true });
    assert.equal(network.tables.drivers[0].last_lat, 4.4447);
    assert.equal(network.tables.drivers[0].last_accuracy_m, 8);
  });

  test("ganancias del día: suma final_fare y cae a la cotización si falta", async () => {
    const now = new Date();
    network = installFakeNetwork({
      tables: {
        trips: [
          completedTrip("t1", now.toISOString()),
          completedTrip("t2", now.toISOString(), { final_fare: null, quoted_fare: 9000 }),
        ],
      },
    });
    const { getDriverEarnings } = await import("@/lib/driver-app/service");
    const summary = await getDriverEarnings(DRIVER_ID, "day", now);
    assert.equal(summary.trips_count, 2);
    assert.equal(summary.total, 20000);
    assert.equal(summary.estimated_count, 1);
  });
});
