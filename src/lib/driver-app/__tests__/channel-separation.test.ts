/**
 * Separación WhatsApp ↔ WhatXia Driver (red simulada, sin Supabase ni Meta).
 * - Cerrar sesión en WhatsApp no cierra Driver ni cambia la disponibilidad.
 * - Cerrar sesión en Driver no cierra WhatsApp.
 * - DRIVER_WHATSAPP_OPERATIONS=off: conectarse/desconectarse y gestionar
 *   servicios por WhatsApp responden «usa WhatXia Driver» sin cambiar nada.
 * - DRIVER_OFFERS_WHATSAPP=off: no salen ofertas a conductores por WhatsApp
 *   y la oferta sigue visible en la app.
 */
import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { IncomingMessage } from "@/types";
import { installFakeNetwork } from "@/lib/driver-offers/__tests__/fake-network";
import { DRIVER_A, PASSWORD, TRIP_ID, baseTables, call, tripRow } from "./fixtures";
import { POST as login } from "@/app/api/driver/auth/login/route";
import { POST as logout } from "@/app/api/driver/auth/logout/route";
import { GET as me } from "@/app/api/driver/me/route";
import { GET as services } from "@/app/api/driver/services/route";
import { POST as location } from "@/app/api/driver/location/route";
import { DRIVER_MENU_IDS } from "@/lib/driver-menu";
import { DRIVER_AUTH_BUTTON_IDS } from "@/lib/driver-auth";
import { DRIVER_USE_APP_MESSAGE } from "@/lib/driver-whatsapp-operations";

type Handler = Parameters<typeof call>[0];
const h = (fn: unknown) => fn as Handler;

let network: ReturnType<typeof installFakeNetwork> | null = null;

afterEach(() => {
  network?.restore();
  network = null;
  delete process.env.DRIVER_WHATSAPP_OPERATIONS;
  delete process.env.DRIVER_OFFERS_WHATSAPP;
});

async function setup(trip = tripRow()) {
  network = installFakeNetwork({ tables: await baseTables(trip) });
  return network;
}

async function appLogin(): Promise<string> {
  const res = await call(h(login), { path: "/api/driver/auth/login", body: { document_id: DRIVER_A.doc, password: PASSWORD } });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  return res.json.token as string;
}

async function press(phone: string, button: string) {
  const { handleIncomingMessage } = await import("@/lib/whatsapp/handler");
  const message: IncomingMessage = { phone, name: "", text: null, button, location: null };
  await handleIncomingMessage(message);
}

function driverA(net: NonNullable<typeof network>) {
  return net.tables.drivers.find((d) => d.id === DRIVER_A.id)!;
}

function sessionRow(net: NonNullable<typeof network>) {
  return net.tables.driver_auth_sessions.find((r) => r.driver_id === DRIVER_A.id);
}

describe("sesiones independientes", () => {
  test("cerrar sesión en WhatsApp no cierra Driver ni cambia la disponibilidad", async () => {
    const net = await setup();
    const token = await appLogin();
    sessionRow(net)!.whatsapp_authenticated = true;
    driverA(net).is_available = true;

    await press(DRIVER_A.phone, DRIVER_AUTH_BUTTON_IDS.LOGOUT);

    assert.equal(sessionRow(net)?.whatsapp_authenticated, false, "WhatsApp quedó cerrado");
    assert.ok(sessionRow(net)?.token_hash, "el token de la app se conserva");
    assert.equal((await call(h(me), { path: "/api/driver/me", token })).status, 200, "Driver sigue con sesión");
    assert.equal(driverA(net).is_available, true, "la disponibilidad no cambió");
  });

  test("sin sesión en la app, el cierre de WhatsApp elimina su fila como antes", async () => {
    const net = await setup();
    net.tables.driver_auth_sessions.push({
      phone: DRIVER_A.phone,
      driver_id: DRIVER_A.id,
      created_at: new Date().toISOString(),
      whatsapp_authenticated: true,
      token_hash: null,
    });
    await press(DRIVER_A.phone, DRIVER_AUTH_BUTTON_IDS.LOGOUT);
    assert.equal(sessionRow(net), undefined);
  });

  test("cerrar sesión en Driver no cierra WhatsApp", async () => {
    const net = await setup();
    const token = await appLogin();
    sessionRow(net)!.whatsapp_authenticated = true;

    assert.equal((await call(h(logout), { path: "/api/driver/auth/logout", token, method: "POST" })).status, 200);
    assert.equal(sessionRow(net)?.whatsapp_authenticated, true, "WhatsApp sigue autenticado");
    assert.equal(sessionRow(net)?.token_hash, null);
  });

  test("iniciar sesión en Driver no abre WhatsApp, e iniciar en WhatsApp no da token a Driver", async () => {
    const net = await setup();
    await appLogin();
    assert.equal(sessionRow(net)?.whatsapp_authenticated, false);

    const { createDriverAuthSession } = await import("@/lib/driver-auth-session");
    net.tables.driver_auth_sessions.length = 0;
    await createDriverAuthSession(DRIVER_A.phone, DRIVER_A.id);
    assert.equal(sessionRow(net)?.token_hash ?? null, null, "WhatsApp no crea token de la app");
  });
});

describe("operaciones del conductor por WhatsApp apagadas", () => {
  test("conectarse/desconectarse por WhatsApp responde «usa WhatXia Driver» y no cambia nada", async () => {
    process.env.DRIVER_WHATSAPP_OPERATIONS = "off";
    const net = await setup();
    net.tables.driver_auth_sessions.push({
      phone: DRIVER_A.phone,
      driver_id: DRIVER_A.id,
      created_at: new Date().toISOString(),
      whatsapp_authenticated: true,
      token_hash: null,
    });
    for (const initial of [true, false]) {
      driverA(net).is_available = initial;
      const before = net.sent.length;
      await press(DRIVER_A.phone, DRIVER_MENU_IDS.TOGGLE_AVAILABILITY);
      assert.equal(driverA(net).is_available, initial);
      assert.ok(net.sent.slice(before).some((m) => m.to === DRIVER_A.phone && m.body.includes("WhatXia Driver")));
    }
  });

  test("aceptar, llegué, iniciar y finalizar por WhatsApp no tocan el viaje", async () => {
    process.env.DRIVER_WHATSAPP_OPERATIONS = "off";
    const net = await setup();
    for (const button of [`aceptar_servicio:${TRIP_ID}`, `rechazar_servicio:${TRIP_ID}`, `llegue:${TRIP_ID}`, `iniciar_viaje:${TRIP_ID}`, `finalizar_viaje:${TRIP_ID}`]) {
      const before = net.sent.length;
      await press(DRIVER_A.phone, button);
      assert.ok(net.sent.slice(before).some((m) => m.body === DRIVER_USE_APP_MESSAGE), `${button} debe remitir a la app`);
    }
    const trip = net.tables.trips.find((t) => t.id === TRIP_ID)!;
    assert.equal(trip.status, "SEARCHING");
    assert.ok(!trip.driver_id);
    assert.equal(net.tables.trip_driver_exclusions.length, 0);
  });

  test("cerrar sesión en WhatsApp con operaciones apagadas nunca cambia la disponibilidad", async () => {
    process.env.DRIVER_WHATSAPP_OPERATIONS = "off";
    const net = await setup();
    net.tables.driver_auth_sessions.push({
      phone: DRIVER_A.phone,
      driver_id: DRIVER_A.id,
      created_at: new Date().toISOString(),
      whatsapp_authenticated: true,
      token_hash: null,
    });
    driverA(net).is_available = true;
    await press(DRIVER_A.phone, DRIVER_AUTH_BUTTON_IDS.LOGOUT);
    assert.equal(driverA(net).is_available, true);
  });

  test("con la variable sin definir se conserva el comportamiento anterior", async () => {
    const net = await setup();
    net.tables.driver_auth_sessions.push({
      phone: DRIVER_A.phone,
      driver_id: DRIVER_A.id,
      created_at: new Date().toISOString(),
      whatsapp_authenticated: true,
      token_hash: null,
    });
    driverA(net).is_available = false;
    await press(DRIVER_A.phone, DRIVER_MENU_IDS.TOGGLE_AVAILABILITY);
    assert.equal(driverA(net).is_available, true);
  });
});

describe("ofertas solo por WhatXia Driver", () => {
  test("la oferta llega a la app y no sale ningún WhatsApp de oferta a conductores", async () => {
    process.env.DRIVER_OFFERS_WHATSAPP = "off";
    const net = await setup();
    const token = await appLogin();
    await call(h(location), { path: "/api/driver/location", token, body: { lat: 4.44, lng: -75.24, accuracy_m: 6 } });

    const offers = await call(h(services), { path: "/api/driver/services", token });
    assert.equal(offers.status, 200);
    assert.ok((offers.json.services as { trip_id: string }[]).some((s) => s.trip_id === TRIP_ID), "la app ve la oferta");
    assert.ok(!net.sent.some((m) => m.buttonIds.some((id) => id.startsWith("aceptar_servicio:"))), "ninguna oferta por WhatsApp");
  });
});
