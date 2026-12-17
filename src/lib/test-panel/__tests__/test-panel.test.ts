import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  assertTestPanelEnabled,
  isTestPanelOperator,
  isTestPassengerPhone,
  testPanelBlockReason,
  TestPanelDisabledError,
} from "@/lib/test-panel/guard";
import {
  cancelTestService,
  createTestService,
  getTestServiceStatus,
  listTestHistory,
  quoteTestTrip,
  type TestPanelDeps,
  type TripRow,
} from "@/lib/test-panel/service";
import { installFakeNetwork } from "@/lib/driver-offers/__tests__/fake-network";
import { baseTables, CITY_ID, DRIVER_A } from "@/lib/driver-app/__tests__/fixtures";
import { realTestPanelDeps } from "@/lib/test-panel/deps";

const STAGING = { WHATXIA_ENV: "staging", NEXT_PUBLIC_SUPABASE_URL: "https://bjuojxfdtjuceblxpuha.supabase.co" };
const PICKUP = { name: "Cra. 5 #60-12", lat: 4.4447, lng: -75.2424 };
const DROPOFF = { name: "C.C. Multicentro", lat: 4.4466, lng: -75.2016 };
const PHONE = "573000000091";
const TRIP_ID = "7e570000-0000-4000-8000-000000000001";

function fakeDeps(overrides: Partial<TestPanelDeps> = {}) {
  const calls: { offer: unknown[][]; cancel: unknown[][] } = { offer: [], cancel: [] };
  const trip: TripRow = {
    id: TRIP_ID, status: "SEARCHING", passenger_phone: PHONE, pickup_label: PICKUP.name, pickup_neighborhood: PICKUP.name,
    dropoff_label: DROPOFF.name, quoted_fare: 12500, final_fare: null, distance_meters: 5155, driver_id: null,
    created_at: new Date().toISOString(),
  };
  const deps: TestPanelDeps = {
    env: STAGING,
    now: () => new Date(),
    estimateRoute: async () => ({ distanceMeters: 5155, durationSeconds: 831 }),
    calculateFare: async (route) => ({ ...(await import("@/lib/test-panel/service")).manualFareQuote(12500, route) }),
    offerTripToDrivers: async (...args) => { calls.offer.push(args); },
    findTripCreatedSince: async () => trip,
    getTripRow: async (id) => (id === trip.id ? trip : null),
    getDriver: async () => null,
    listOfferAudience: async () => [],
    listExcludedDriverIds: async () => [],
    cancelTripAsPassenger: async (...args) => { calls.cancel.push(args); trip.status = "CANCELLED"; },
    listTestTrips: async () => [trip],
    ...overrides,
  };
  return { deps, calls, trip };
}

describe("panel de pruebas: protección de staging", () => {
  test("solo con WHATXIA_ENV=staging y Supabase que no sea producción", () => {
    assert.equal(testPanelBlockReason(STAGING), null);
    assert.match(testPanelBlockReason({ ...STAGING, WHATXIA_ENV: "production" }) ?? "", /staging/);
    assert.match(testPanelBlockReason({ NEXT_PUBLIC_SUPABASE_URL: STAGING.NEXT_PUBLIC_SUPABASE_URL }) ?? "", /staging/);
    assert.match(
      testPanelBlockReason({ WHATXIA_ENV: "staging", NEXT_PUBLIC_SUPABASE_URL: "https://vquuizixlkqflmyiwvmy.supabase.co" }) ?? "",
      /producción/,
    );
    assert.throws(() => assertTestPanelEnabled({}), TestPanelDisabledError);
  });

  test("todas las operaciones se niegan fuera de staging, sin tocar el despacho", async () => {
    const { deps, calls } = fakeDeps({ env: { WHATXIA_ENV: "production", NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co" } });
    const input = { pickup: PICKUP, dropoff: DROPOFF, passengerPhone: PHONE };
    await assert.rejects(quoteTestTrip(input, deps), TestPanelDisabledError);
    await assert.rejects(createTestService(input, deps), TestPanelDisabledError);
    await assert.rejects(getTestServiceStatus(TRIP_ID, deps), TestPanelDisabledError);
    await assert.rejects(cancelTestService(TRIP_ID, deps), TestPanelDisabledError);
    await assert.rejects(listTestHistory(deps), TestPanelDisabledError);
    assert.equal(calls.offer.length, 0);
    assert.equal(calls.cancel.length, 0);
  });

  test("solo usuarios con el rol de operador en app_metadata", () => {
    assert.ok(isTestPanelOperator({ app_metadata: { whatxia_role: "test_panel_operator" } }));
    assert.ok(!isTestPanelOperator({ app_metadata: {} }));
    assert.ok(!isTestPanelOperator({ app_metadata: { whatxia_role: "admin" } }));
    assert.ok(!isTestPanelOperator(null));
  });

  test("solo pasajeros ficticios 573000000091–099", async () => {
    assert.ok(isTestPassengerPhone("573000000091"));
    assert.ok(isTestPassengerPhone("+57 300 000 0099"));
    assert.ok(!isTestPassengerPhone("573001112233"));
    const { deps, calls } = fakeDeps();
    const r = await createTestService({ pickup: PICKUP, dropoff: DROPOFF, passengerPhone: "573001112233" }, deps);
    assert.equal(r.ok, false);
    assert.equal(calls.offer.length, 0);
  });

  test("no consulta ni cancela viajes de pasajeros reales", async () => {
    const { deps, calls, trip } = fakeDeps();
    trip.passenger_phone = "573001112233";
    await assert.rejects(getTestServiceStatus(TRIP_ID, deps), /pasajero de prueba/);
    await assert.rejects(cancelTestService(TRIP_ID, deps), /pasajero de prueba/);
    assert.equal(calls.cancel.length, 0);
  });
});

describe("panel de pruebas: ruta y tarifa", () => {
  test("con proveedor de rutas: motor de tarifas", async () => {
    const { deps } = fakeDeps();
    const q = await quoteTestTrip({ pickup: PICKUP, dropoff: DROPOFF }, deps);
    assert.ok(q.ok);
    assert.equal(q.routeSource, "provider");
    assert.equal(q.fareSource, "engine");
    assert.equal(q.quote.amount, 12500);
  });

  test("sin proveedor de rutas: pide datos manuales", async () => {
    const { deps } = fakeDeps({ estimateRoute: async () => { throw new Error("Falta GOOGLE_MAPS_API_KEY en el entorno."); } });
    const q = await quoteTestTrip({ pickup: PICKUP, dropoff: DROPOFF }, deps);
    assert.equal(q.ok, false);
    assert.ok(!q.ok && q.needsManual);
    assert.match(q.notes.join(" "), /GOOGLE_MAPS_API_KEY/);
  });

  test("distancia manual: la tarifa la calcula el motor real", async () => {
    let seen: unknown = null;
    const { deps } = fakeDeps({
      estimateRoute: async () => { throw new Error("sin proveedor"); },
      calculateFare: async (route) => { seen = route; return (await import("@/lib/test-panel/service")).manualFareQuote(9800, route); },
    });
    const q = await quoteTestTrip({ pickup: PICKUP, dropoff: DROPOFF, manualDistanceKm: 3.2, manualDurationMin: 9 }, deps);
    assert.ok(q.ok);
    assert.equal(q.routeSource, "manual");
    assert.equal(q.fareSource, "engine");
    assert.deepEqual(seen, { distanceMeters: 3200, durationSeconds: 540 });
    const sinDuracion = await quoteTestTrip({ pickup: PICKUP, dropoff: DROPOFF, manualDistanceKm: 3.2 }, deps);
    assert.equal(sinDuracion.ok, false);
  });

  test("tarifa manual: sin ruta se publica con la tarifa indicada", async () => {
    const { deps } = fakeDeps({ estimateRoute: async () => { throw new Error("sin proveedor"); } });
    const q = await quoteTestTrip({ pickup: PICKUP, dropoff: DROPOFF, manualFare: 15000 }, deps);
    assert.ok(q.ok);
    assert.equal(q.route, null);
    assert.equal(q.fareSource, "manual");
    assert.equal(q.quote.amount, 15000);
  });

  test("origen fuera de Ibagué se rechaza", async () => {
    const { deps } = fakeDeps();
    const q = await quoteTestTrip({ pickup: { name: "Bogotá", lat: 4.711, lng: -74.072 }, dropoff: DROPOFF }, deps);
    assert.equal(q.ok, false);
  });
});

describe("panel de pruebas: crear y enviar", () => {
  test("usa offerTripToDrivers con origen, destino, ruta y tarifa", async () => {
    const { deps, calls } = fakeDeps();
    const r = await createTestService({ pickup: PICKUP, dropoff: DROPOFF, passengerPhone: PHONE }, deps);
    assert.ok(r.ok);
    assert.equal(calls.offer.length, 1);
    const [phone, zone, details] = calls.offer[0] as [string, string, { pickup: { location: unknown }; route?: unknown; quote?: { amount: number } }];
    assert.equal(phone, PHONE);
    assert.equal(zone, PICKUP.name);
    assert.deepEqual(details.pickup.location, { lat: PICKUP.lat, lng: PICKUP.lng });
    assert.deepEqual(details.route, { distanceMeters: 5155, durationSeconds: 831 });
    assert.equal(details.quote?.amount, 12500);
  });

  test("si el despacho no crea el viaje lo informa (p. ej. sin conductores)", async () => {
    const { deps } = fakeDeps({ findTripCreatedSince: async () => null });
    const r = await createTestService({ pickup: PICKUP, dropoff: DROPOFF, passengerPhone: PHONE }, deps);
    assert.equal(r.ok, false);
    assert.match(!r.ok ? r.error : "", /no había conductores/);
  });

  test("cancelar usa el camino real del pasajero", async () => {
    const { deps, calls } = fakeDeps();
    const r = await cancelTestService(TRIP_ID, deps);
    assert.deepEqual(r, { ok: true, status: "CANCELLED" });
    assert.deepEqual(calls.cancel[0], [PHONE, TRIP_ID]);
  });
});

describe("panel de pruebas: integración con el despacho real (red simulada)", () => {
  let network: ReturnType<typeof installFakeNetwork> | null = null;
  const saved = { ...process.env };
  afterEach(() => {
    network?.restore();
    network = null;
    process.env = { ...saved };
  });

  test("crear → oferta visible para el conductor conectado → cancelar", async () => {
    const tables = await baseTables();
    tables.trips = [];
    network = installFakeNetwork({ tables });
    process.env.WHATXIA_ENV = "staging";
    process.env.WHATSAPP_DRY_RUN = "on";
    const deps = realTestPanelDeps();

    const created = await createTestService(
      { pickup: PICKUP, dropoff: DROPOFF, passengerPhone: PHONE, manualDistanceKm: 5.2, manualDurationMin: 14, manualFare: 12500 },
      deps,
    );
    assert.ok(created.ok, !created.ok ? created.error : "");
    assert.equal(created.trip.status, "SEARCHING");
    assert.equal(created.trip.quoted_fare, 12500);
    const row = tables.trips.find((t) => t.id === created.trip.id)!;
    assert.equal(row.city_id, CITY_ID);

    const status = await getTestServiceStatus(created.trip.id, deps);
    assert.ok(status.offerAudience.some((d) => d.id === DRIVER_A.id), "el conductor disponible ve la oferta");

    const history = await listTestHistory(deps);
    assert.ok(history.some((t) => t.id === created.trip.id));

    const cancelled = await cancelTestService(created.trip.id, deps);
    assert.deepEqual(cancelled, { ok: true, status: "CANCELLED" });
  });
});
