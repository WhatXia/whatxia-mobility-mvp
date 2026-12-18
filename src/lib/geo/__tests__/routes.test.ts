/**
 * estimateRoute() con Google Routes API (fetch simulado; nunca sale a la red).
 */
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { GoogleMapsConfigError, isGoogleMapsServerKeyConfigured } from "@/lib/geo/config";
import { decodePolyline } from "@/lib/geo/polyline";
import { estimateRoute, parseRoutesResponse } from "@/lib/geo/routes";

type Call = { url: string; init: RequestInit };
const realFetch = globalThis.fetch;
const env = { key: process.env.GOOGLE_MAPS_API_KEY, provider: process.env.GEO_EXPERIMENTAL_PROVIDER };
let calls: Call[] = [];

function mockFetch(responses: Array<{ status: number; body: unknown }>) {
  calls = [];
  globalThis.fetch = (async (url: string | URL, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    const next = responses.shift() ?? { status: 500, body: { error: "sin respuesta" } };
    return new Response(JSON.stringify(next.body), { status: next.status });
  }) as typeof fetch;
}

const A = { lat: 4.4447, lng: -75.2424 };
const B = { lat: 4.4278, lng: -75.2011 };
const OK = { routes: [{ distanceMeters: 5155, duration: "831s", polyline: { encodedPolyline: "_p~iF~ps|U_ulLnnqC" } }] };

beforeEach(() => {
  process.env.GOOGLE_MAPS_API_KEY = "test-server-key";
  delete process.env.GEO_EXPERIMENTAL_PROVIDER;
  console.warn = () => undefined;
  console.error = () => undefined;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  if (env.key === undefined) delete process.env.GOOGLE_MAPS_API_KEY;
  else process.env.GOOGLE_MAPS_API_KEY = env.key;
  if (env.provider !== undefined) process.env.GEO_EXPERIMENTAL_PROVIDER = env.provider;
});

describe("estimateRoute (Google Routes API)", () => {
  test("devuelve distancia, duración y polilínea; la llave va en cabecera, no en la URL", async () => {
    mockFetch([{ status: 200, body: OK }]);
    const r = await estimateRoute(A, B);
    assert.deepEqual(r, { distanceMeters: 5155, durationSeconds: 831, polylineEncoded: "_p~iF~ps|U_ulLnnqC" });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://routes.googleapis.com/directions/v2:computeRoutes");
    assert.ok(!calls[0].url.includes("key="));
    const headers = calls[0].init.headers as Record<string, string>;
    assert.equal(headers["X-Goog-Api-Key"], "test-server-key");
    assert.equal(headers["X-Goog-FieldMask"], "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline");
    const body = JSON.parse(String(calls[0].init.body));
    assert.equal(body.travelMode, "DRIVE");
    assert.equal(body.routingPreference, "TRAFFIC_AWARE");
    assert.deepEqual(body.origin.location.latLng, { latitude: A.lat, longitude: A.lng });
    assert.deepEqual(body.destination.location.latLng, { latitude: B.lat, longitude: B.lng });
  });

  test("sin llave: error de configuración y ninguna petición", async () => {
    delete process.env.GOOGLE_MAPS_API_KEY;
    mockFetch([]);
    assert.equal(isGoogleMapsServerKeyConfigured(), false);
    await assert.rejects(estimateRoute(A, B), GoogleMapsConfigError);
    assert.equal(calls.length, 0);
  });

  test("llave rechazada (403): no reintenta en UNAWARE", async () => {
    mockFetch([{ status: 403, body: { error: { status: "PERMISSION_DENIED" } } }]);
    await assert.rejects(estimateRoute(A, B), /403/);
    assert.equal(calls.length, 1);
  });

  test("falla TRAFFIC_AWARE (5xx dos veces): reintenta TRAFFIC_UNAWARE", async () => {
    mockFetch([
      { status: 503, body: {} },
      { status: 503, body: {} },
      { status: 200, body: OK },
    ]);
    const r = await estimateRoute(A, B);
    assert.equal(r.distanceMeters, 5155);
    assert.equal(calls.length, 3);
    assert.equal(JSON.parse(String(calls[2].init.body)).routingPreference, "TRAFFIC_UNAWARE");
  });

  test("respuesta sin ruta: error claro", () => {
    assert.throws(() => parseRoutesResponse({ routes: [] }), /no devolvió una ruta/);
    assert.equal(parseRoutesResponse({ routes: [{ distanceMeters: 10, duration: "1.6s" }] }).durationSeconds, 2);
  });

  test("decodePolyline (ejemplo oficial de Google)", () => {
    assert.deepEqual(decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@"), [
      { lat: 38.5, lng: -120.2 },
      { lat: 40.7, lng: -120.95 },
      { lat: 43.252, lng: -126.453 },
    ]);
  });
});
