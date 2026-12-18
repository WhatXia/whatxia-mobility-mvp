import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { testPanelMapsBrowserKey } from "@/lib/test-panel/guard";
import { nextPickTarget, parsePoint, roundCoordinate, routePath } from "@/lib/test-panel/map-picker";

const STAGING = { WHATXIA_ENV: "staging", NEXT_PUBLIC_SUPABASE_URL: "https://bjuojxfdtjuceblxpuha.supabase.co" };

describe("panel de pruebas: llave del mapa en el navegador", () => {
  test("solo en staging y solo la llave de navegador", () => {
    assert.equal(testPanelMapsBrowserKey(STAGING), null);
    assert.equal(testPanelMapsBrowserKey({ ...STAGING, GOOGLE_MAPS_BROWSER_API_KEY: " browser-key " }), "browser-key");
    assert.equal(testPanelMapsBrowserKey({ ...STAGING, WHATXIA_ENV: "production", GOOGLE_MAPS_BROWSER_API_KEY: "browser-key" }), null);
    assert.equal(
      testPanelMapsBrowserKey({ WHATXIA_ENV: "staging", NEXT_PUBLIC_SUPABASE_URL: "https://vquuizixlkqflmyiwvmy.supabase.co", GOOGLE_MAPS_BROWSER_API_KEY: "k" }),
      null,
    );
  });

  test("nunca entrega la llave del servidor al navegador", () => {
    assert.equal(testPanelMapsBrowserKey({ ...STAGING, GOOGLE_MAPS_API_KEY: "same", GOOGLE_MAPS_BROWSER_API_KEY: "same" }), null);
  });
});

describe("panel de pruebas: selección en el mapa", () => {
  test("alterna origen → destino", () => {
    assert.equal(nextPickTarget("pickup"), "dropoff");
    assert.equal(nextPickTarget("dropoff"), "pickup");
  });

  test("redondea y valida coordenadas", () => {
    assert.equal(roundCoordinate(4.44471234567), 4.444712);
    assert.deepEqual(parsePoint("4,4447", "-75.2424"), { lat: 4.4447, lng: -75.2424 });
    assert.equal(parsePoint("", "-75"), null);
    assert.equal(parsePoint("abc", "-75"), null);
    assert.equal(parsePoint("95", "-75"), null);
  });

  test("dibuja la ruta del proveedor o, sin ella, la línea recta aproximada", () => {
    const a = { lat: 4.4447, lng: -75.2424 };
    const b = { lat: 4.4466, lng: -75.2016 };
    const exact = routePath(a, b, { polylineEncoded: "_p~iF~ps|U_ulLnnqC" });
    assert.equal(exact.exact, true);
    assert.equal(exact.points.length, 2);
    assert.deepEqual(routePath(a, b, null), { points: [a, b], exact: false });
    assert.deepEqual(routePath(a, null, null), { points: [], exact: false });
  });
});
