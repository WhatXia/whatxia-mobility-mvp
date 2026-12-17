/**
 * Datos de prueba de la API del conductor (Ibagué) para la red simulada.
 * Basado en los datos de dispatch-wiring.test.ts.
 */
import { NextRequest } from "next/server";
import { hashPassword } from "@/lib/driver-password";
import type { Row } from "@/lib/driver-offers/__tests__/fake-network";

export const CITY_ID = "11111111-1111-1111-1111-111111111111";
export const TRIP_ID = "22222222-2222-2222-2222-222222222222";
export const PASSENGER_ID = "33333333-3333-3333-3333-333333333333";
export const PASSENGER_PHONE = "573001112233";
export const PASSWORD = "clave-segura-123";

export const DRIVER_A = { id: "aaaaaaaa-0000-0000-0000-00000000000a", phone: "573104445566", doc: "1110000001" };
export const DRIVER_B = { id: "bbbbbbbb-0000-0000-0000-00000000000b", phone: "573207778899", doc: "1110000002" };

export async function driverRow(
  d: { id: string; phone: string; doc: string },
  overrides: Row = {},
): Promise<Row> {
  return {
    id: d.id,
    phone: d.phone,
    name: `Conductor ${d.phone.slice(-4)}`,
    full_name: `Conductor ${d.phone.slice(-4)}`,
    preferred_name: null,
    plate: `WX${d.phone.slice(-4)}`,
    document_id: d.doc,
    email: null,
    address: null,
    city: "Ibagué",
    vehicle_brand: "Hyundai",
    vehicle_model: "Atos",
    vehicle_color: "Amarillo",
    vehicle_year: 2016,
    soat_expires_at: "2099-01-01",
    techno_expires_at: "2099-01-01",
    license_expires_at: "2099-01-01",
    operation_expires_at: "2099-01-01",
    is_available: false,
    status: "active",
    documents_blocked: false,
    documents_blocked_reason: null,
    suspended_until: null,
    city_id: CITY_ID,
    cancel_policy_count: 0,
    password_hash: await hashPassword(PASSWORD),
    referral_code: null,
    last_lat: null,
    last_lng: null,
    last_accuracy_m: null,
    last_location_at: null,
    created_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

export function tripRow(overrides: Row = {}): Row {
  return {
    id: TRIP_ID,
    passenger_id: PASSENGER_ID,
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
    pickup_code_hash: null,
    pickup_code_attempts: 0,
    pickup_code_verified_at: null,
    ...overrides,
  };
}

export async function baseTables(trip: Row = tripRow()): Promise<Record<string, Row[]>> {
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
        multicity_enabled: false,
      },
    ],
    drivers: [
      await driverRow(DRIVER_A, { is_available: true }),
      await driverRow(DRIVER_B, { is_available: true }),
    ],
    passengers: [
      {
        id: PASSENGER_ID,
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
    trip_driver_exclusions: [],
    passenger_ratings: [],
    driver_auth_sessions: [],
    driver_app_auth_events: [],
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

/** Llama un handler de ruta de Next como lo haría la app. */
export async function call(
  handler: (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>,
  input: {
    method?: "GET" | "POST";
    path: string;
    token?: string | null;
    body?: unknown;
    params?: Record<string, string>;
  },
): Promise<{ status: number; json: Record<string, unknown> }> {
  const request = new NextRequest(`http://localhost${input.path}`, {
    method: input.method ?? (input.body !== undefined ? "POST" : "GET"),
    headers: {
      ...(input.token ? { authorization: `Bearer ${input.token}` } : {}),
      ...(input.body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: input.body !== undefined ? JSON.stringify(input.body) : undefined,
  });
  const response = await handler(request, { params: Promise.resolve(input.params ?? {}) });
  const text = await response.text();
  return { status: response.status, json: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
}
