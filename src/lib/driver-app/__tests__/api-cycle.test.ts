/**
 * Pruebas de integración de la API de WhatXia Driver a través de los handlers
 * HTTP reales (Next route handlers) sobre la red simulada.
 *
 * Cubre: ciclo completo, recuperación de sesión, seguridad entre conductores,
 * concurrencia de aceptación, rechazos, código de seguridad (flag) y rutas.
 */
import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { installFakeNetwork } from "@/lib/driver-offers/__tests__/fake-network";
import {
  DRIVER_A,
  DRIVER_B,
  PASSENGER_PHONE,
  PASSWORD,
  TRIP_ID,
  baseTables,
  call,
  tripRow,
} from "./fixtures";

import { POST as login } from "@/app/api/driver/auth/login/route";
import { POST as logout } from "@/app/api/driver/auth/logout/route";
import { GET as me } from "@/app/api/driver/me/route";
import { POST as availability } from "@/app/api/driver/availability/route";
import { POST as location } from "@/app/api/driver/location/route";
import { GET as services } from "@/app/api/driver/services/route";
import { POST as accept } from "@/app/api/driver/services/[tripId]/accept/route";
import { POST as arrived } from "@/app/api/driver/services/[tripId]/arrived/route";
import { POST as start } from "@/app/api/driver/services/[tripId]/start/route";
import { POST as finish } from "@/app/api/driver/services/[tripId]/finish/route";
import { POST as reject } from "@/app/api/driver/services/[tripId]/reject/route";
import { GET as route } from "@/app/api/driver/services/[tripId]/route/route";
import { GET as status } from "@/app/api/driver/services/[tripId]/status/route";
import { GET as earnings } from "@/app/api/driver/earnings/route";
import { GET as trips } from "@/app/api/driver/trips/route";
import { decodePolyline } from "@/lib/driver-app/route";

type Handler = Parameters<typeof call>[0];
const h = (fn: unknown) => fn as Handler;

let network: ReturnType<typeof installFakeNetwork> | null = null;

afterEach(() => {
  network?.restore();
  network = null;
  delete process.env.TRIP_PICKUP_CODE;
});

async function setup(trip = tripRow()) {
  network = installFakeNetwork({ tables: await baseTables(trip) });
  return network;
}

async function tokenFor(doc: string): Promise<string> {
  const res = await call(h(login), { path: "/api/driver/auth/login", body: { document_id: doc, password: PASSWORD } });
  assert.equal(res.status, 200, `login ${doc}: ${JSON.stringify(res.json)}`);
  return res.json.token as string;
}

const tripPath = (action: string) => ({
  path: `/api/driver/services/${TRIP_ID}/${action}`,
  params: { tripId: TRIP_ID },
});

describe("ciclo completo de un servicio", () => {
  test("login → conectar → oferta → aceptar → llegué → iniciar → finalizar → ganancias", async () => {
    const net = await setup();
    const token = await tokenFor(DRIVER_A.doc);

    const loc = await call(h(location), {
      path: "/api/driver/location",
      token,
      body: { lat: 4.44, lng: -75.24, accuracy_m: 6 },
    });
    assert.deepEqual(loc.json, { ok: true, stored: true });

    const offers = await call(h(services), { path: "/api/driver/services", token });
    assert.equal(offers.status, 200);
    const list = offers.json.services as { trip_id: string; distance_to_pickup_m: number }[];
    assert.equal(list.length, 1);
    assert.equal(list[0].trip_id, TRIP_ID);
    assert.ok(list[0].distance_to_pickup_m > 0, "distancia al pasajero desde el GPS");

    const accepted = await call(h(accept), { ...tripPath("accept"), token, method: "POST" });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.json));
    assert.equal(net.tables.trips[0].status, "ETA_INFORMED");
    assert.ok(net.sent.some((m) => m.to === PASSENGER_PHONE), "el pasajero recibe la asignación por WhatsApp");

    // No se puede saltar etapas.
    assert.equal((await call(h(start), { ...tripPath("start"), token, method: "POST" })).status, 409);
    assert.equal((await call(h(finish), { ...tripPath("finish"), token, method: "POST" })).status, 409);

    assert.equal((await call(h(arrived), { ...tripPath("arrived"), token, method: "POST" })).status, 200);
    assert.equal(net.tables.trips[0].status, "DRIVER_ARRIVED");

    assert.equal((await call(h(start), { ...tripPath("start"), token, method: "POST" })).status, 200);
    assert.equal(net.tables.trips[0].status, "IN_PROGRESS");

    const done = await call(h(finish), { ...tripPath("finish"), token, method: "POST" });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.equal(net.tables.trips[0].status, "COMPLETED");
    assert.equal(typeof done.json.final_fare, "number");

    const day = await call(h(earnings), { path: "/api/driver/earnings?period=day", token });
    assert.equal(day.json.trips_count, 1);
    assert.equal(day.json.total, done.json.final_fare);

    const history = await call(h(trips), { path: "/api/driver/trips", token });
    assert.equal((history.json.trips as unknown[]).length, 1);

    const meAfter = await call(h(me), { path: "/api/driver/me", token });
    assert.equal(meAfter.json.active_trip, null);
    assert.equal((meAfter.json.driver as { is_available: boolean }).is_available, true, "queda disponible");
  });
});

describe("recuperación de sesión y viaje activo", () => {
  test("al reabrir, GET /me devuelve el viaje en curso con su estado", async () => {
    await setup(
      tripRow({ status: "IN_PROGRESS", driver_id: DRIVER_A.id, driver_phone: DRIVER_A.phone, started_at: new Date().toISOString() }),
    );
    const token = await tokenFor(DRIVER_A.doc);
    const res = await call(h(me), { path: "/api/driver/me", token });
    assert.equal(res.status, 200);
    const active = res.json.active_trip as { trip_id: string; status: string; requires_pickup_code: boolean };
    assert.equal(active.trip_id, TRIP_ID);
    assert.equal(active.status, "IN_PROGRESS");
    assert.equal(active.requires_pickup_code, false);
    assert.deepEqual(res.json.features, { pickup_code: false });
    assert.equal(JSON.stringify(res.json).includes("password_hash"), false, "no expone el hash");
    assert.equal(JSON.stringify(res.json).includes(PASSENGER_PHONE), false, "no expone el teléfono del pasajero");
  });

  test("viaje cancelado por el pasajero: /me ya no lo devuelve y /status informa CANCELLED", async () => {
    const net = await setup(tripRow({ status: "ETA_INFORMED", driver_id: DRIVER_A.id, driver_phone: DRIVER_A.phone }));
    const token = await tokenFor(DRIVER_A.doc);
    net.tables.trips[0].status = "CANCELLED";
    const res = await call(h(me), { path: "/api/driver/me", token });
    assert.equal(res.json.active_trip, null);
    const st = await call(h(status), { ...tripPath("status"), token });
    assert.equal(st.json.status, "CANCELLED");
    assert.equal((await call(h(arrived), { ...tripPath("arrived"), token, method: "POST" })).status, 409);
  });

  test("token vencido o revocado → 401; logout no cierra la sesión de WhatsApp", async () => {
    const net = await setup();
    const token = await tokenFor(DRIVER_A.doc);
    net.tables.driver_auth_sessions[0].whatsapp_authenticated = true;

    assert.equal((await call(h(logout), { path: "/api/driver/auth/logout", token, method: "POST" })).status, 200);
    assert.equal((await call(h(me), { path: "/api/driver/me", token })).status, 401);
    assert.equal(net.tables.driver_auth_sessions.length, 1, "la fila del bot se conserva");
    assert.equal(net.tables.driver_auth_sessions[0].token_hash, null);
  });

  test("sin token o con token inventado → 401", async () => {
    await setup();
    assert.equal((await call(h(me), { path: "/api/driver/me" })).status, 401);
    assert.equal((await call(h(me), { path: "/api/driver/me", token: "inventado" })).status, 401);
  });
});

describe("seguridad entre conductores", () => {
  test("B no puede operar, consultar ni pedir ruta del viaje de A", async () => {
    await setup(tripRow({ status: "ETA_INFORMED", driver_id: DRIVER_A.id, driver_phone: DRIVER_A.phone }));
    const tokenB = await tokenFor(DRIVER_B.doc);
    for (const [fn, action] of [
      [arrived, "arrived"],
      [start, "start"],
      [finish, "finish"],
    ] as const) {
      const res = await call(h(fn), { ...tripPath(action), token: tokenB, method: "POST" });
      assert.equal(res.status, 403, `${action} debe ser 403`);
    }
    assert.equal((await call(h(status), { ...tripPath("status"), token: tokenB })).status, 403);
    const r = await call(h(route), {
      path: `/api/driver/services/${TRIP_ID}/route?lat=4.44&lng=-75.24`,
      params: { tripId: TRIP_ID },
      token: tokenB,
    });
    assert.equal(r.status, 403);
  });

  test("conductor con documentos bloqueados no ve ofertas ni se conecta", async () => {
    const net = await setup();
    net.tables.drivers[0].documents_blocked = true;
    net.tables.drivers[0].is_available = false;
    const token = await tokenFor(DRIVER_A.doc);
    const res = await call(h(availability), { path: "/api/driver/availability", token, body: { available: true } });
    assert.equal(res.status, 403);
    const offers = await call(h(services), { path: "/api/driver/services", token });
    assert.deepEqual(offers.json.services, []);
  });
});

describe("concurrencia", () => {
  test("dos conductores aceptan a la vez: exactamente uno gana", async () => {
    const net = await setup();
    const [tokenA, tokenB] = [await tokenFor(DRIVER_A.doc), await tokenFor(DRIVER_B.doc)];
    const results = await Promise.all([
      call(h(accept), { ...tripPath("accept"), token: tokenA, method: "POST" }),
      call(h(accept), { ...tripPath("accept"), token: tokenB, method: "POST" }),
    ]);
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 409], JSON.stringify(results.map((r) => r.json)));
    const winner = results[0].status === 200 ? DRIVER_A : DRIVER_B;
    assert.equal(net.tables.trips[0].driver_id, winner.id);
    const loser = net.tables.drivers.find((d) => d.id !== winner.id);
    assert.equal(loser?.is_available, true, "el perdedor sigue disponible");
  });

  test("doble toque en FINALIZAR: el segundo responde 409 y la tarifa no cambia", async () => {
    const net = await setup(
      tripRow({ status: "IN_PROGRESS", driver_id: DRIVER_A.id, driver_phone: DRIVER_A.phone, started_at: new Date().toISOString() }),
    );
    const token = await tokenFor(DRIVER_A.doc);
    const [a, b] = await Promise.all([
      call(h(finish), { ...tripPath("finish"), token, method: "POST" }),
      call(h(finish), { ...tripPath("finish"), token, method: "POST" }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    assert.equal(net.tables.trips[0].status, "COMPLETED");
  });
});

describe("rechazo de ofertas", () => {
  test("rechazar registra la exclusión con motivo y la oferta desaparece solo para ese conductor", async () => {
    const net = await setup();
    const [tokenA, tokenB] = [await tokenFor(DRIVER_A.doc), await tokenFor(DRIVER_B.doc)];
    const res = await call(h(reject), { ...tripPath("reject"), token: tokenA, body: { reason: "timeout" } });
    assert.equal(res.status, 200);
    assert.deepEqual(
      net.tables.trip_driver_exclusions.map((r) => [r.driver_id, r.reason, r.source]),
      [[DRIVER_A.id, "timeout", "driver_app"]],
    );
    assert.deepEqual((await call(h(services), { path: "/api/driver/services", token: tokenA })).json.services, []);
    assert.equal(((await call(h(services), { path: "/api/driver/services", token: tokenB })).json.services as unknown[]).length, 1);
    // Rechazado no puede aceptar después.
    assert.notEqual((await call(h(accept), { ...tripPath("accept"), token: tokenA, method: "POST" })).status, 200);
  });

  test("motivo inválido → 400; viaje ya asignado → 409", async () => {
    await setup(tripRow({ status: "ASSIGNED", driver_id: DRIVER_B.id }));
    const token = await tokenFor(DRIVER_A.doc);
    assert.equal((await call(h(reject), { ...tripPath("reject"), token, body: { reason: "x" } })).status, 400);
    assert.equal((await call(h(reject), { ...tripPath("reject"), token, body: {} })).status, 409);
  });
});

describe("código de seguridad (feature flag)", () => {
  test("flag apagado: no se emite código, no hay mensaje extra y el inicio no lo pide", async () => {
    const net = await setup();
    const token = await tokenFor(DRIVER_A.doc);
    await call(h(accept), { ...tripPath("accept"), token, method: "POST" });
    assert.equal(net.tables.trips[0].pickup_code_hash, null);
    assert.equal(net.sent.some((m) => m.body.includes("código de seguridad")), false);
    await call(h(arrived), { ...tripPath("arrived"), token, method: "POST" });
    assert.equal((await call(h(start), { ...tripPath("start"), token, method: "POST" })).status, 200);
  });

  test("flag encendido: código por WhatsApp, inicio exige el código, incorrecto descuenta, correcto inicia", async () => {
    process.env.TRIP_PICKUP_CODE = "on";
    const net = await setup();
    const token = await tokenFor(DRIVER_A.doc);
    await call(h(accept), { ...tripPath("accept"), token, method: "POST" });

    const msg = net.sent.find((m) => m.to === PASSENGER_PHONE && m.body.includes("código de seguridad"));
    assert.ok(msg, "el pasajero recibe el código");
    const code = /\*(\d{4})\*/.exec(msg.body)?.[1];
    assert.ok(code);
    assert.equal(JSON.stringify(net.tables.trips[0]).includes(`"${code}"`), false, "no se guarda en claro");

    const meRes = await call(h(me), { path: "/api/driver/me", token });
    assert.equal((meRes.json.active_trip as { requires_pickup_code: boolean }).requires_pickup_code, true);

    await call(h(arrived), { ...tripPath("arrived"), token, method: "POST" });
    const missing = await call(h(start), { ...tripPath("start"), token, method: "POST" });
    assert.equal(missing.status, 422);
    assert.equal(missing.json.reason, "CODE_REQUIRED");

    const wrong = code === "0000" ? "1111" : "0000";
    const bad = await call(h(start), { ...tripPath("start"), token, body: { pickup_code: wrong } });
    assert.equal(bad.status, 422);
    assert.equal(bad.json.attempts_left, 4);
    assert.equal(net.tables.trips[0].status, "DRIVER_ARRIVED");

    const ok = await call(h(start), { ...tripPath("start"), token, body: { pickup_code: code } });
    assert.equal(ok.status, 200);
    assert.equal(net.tables.trips[0].status, "IN_PROGRESS");
  });

  test("flag encendido: 5 intentos fallidos bloquean el inicio (423)", async () => {
    process.env.TRIP_PICKUP_CODE = "on";
    const { hashPickupCode } = await import("@/lib/driver-app/pickup-code");
    await setup(
      tripRow({
        status: "DRIVER_ARRIVED",
        driver_id: DRIVER_A.id,
        driver_phone: DRIVER_A.phone,
        pickup_code_hash: hashPickupCode(TRIP_ID, "4321"),
      }),
    );
    const token = await tokenFor(DRIVER_A.doc);
    let last = { status: 0, json: {} as Record<string, unknown> };
    for (let i = 0; i < 5; i += 1) {
      last = await call(h(start), { ...tripPath("start"), token, body: { pickup_code: "0000" } });
    }
    assert.equal(last.status, 423);
    const after = await call(h(start), { ...tripPath("start"), token, body: { pickup_code: "4321" } });
    assert.equal(after.status, 423, "ni el código correcto pasa tras el bloqueo");
  });
});

describe("rutas", () => {
  test("decodifica el polyline de referencia de Google", () => {
    assert.deepEqual(decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@"), [
      { lat: 38.5, lng: -120.2 },
      { lat: 40.7, lng: -120.95 },
      { lat: 43.252, lng: -126.453 },
    ]);
  });

  test("ruta hacia la recogida desde la posición del conductor", async () => {
    await setup(tripRow({ status: "ETA_INFORMED", driver_id: DRIVER_A.id, driver_phone: DRIVER_A.phone }));
    const token = await tokenFor(DRIVER_A.doc);
    const res = await call(h(route), {
      path: `/api/driver/services/${TRIP_ID}/route?lat=4.44&lng=-75.24`,
      params: { tripId: TRIP_ID },
      token,
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json.target, "pickup");
    assert.equal(res.json.distance_meters, 5155);
    assert.ok((res.json.points as unknown[]).length >= 2);
  });

  test("en el punto de recogida no hay ruta (409) y origen inválido → 400", async () => {
    await setup(tripRow({ status: "DRIVER_ARRIVED", driver_id: DRIVER_A.id, driver_phone: DRIVER_A.phone }));
    const token = await tokenFor(DRIVER_A.doc);
    const base = { params: { tripId: TRIP_ID }, token };
    assert.equal((await call(h(route), { ...base, path: `/api/driver/services/${TRIP_ID}/route?lat=4.44&lng=-75.24` })).status, 409);
    assert.equal((await call(h(route), { ...base, path: `/api/driver/services/${TRIP_ID}/route?lat=abc&lng=1` })).status, 400);
  });
});
