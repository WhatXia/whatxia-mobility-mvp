/**
 * Panel de Pruebas (STAGING): orquesta funciones existentes, sin lógica propia
 * de reservas ni de despacho.
 *
 * - Ruta y tarifa: estimateRoute() + calculateFare(), como el bot.
 * - Crear y enviar: offerTripToDrivers() (DispatchEngine.publishOffer).
 * - Cancelar: cancelTripAsPassenger(), el camino real del pasajero.
 * - Oferta en la app: listEligibleDriversForTripOffer(), la misma regla que
 *   GET /api/driver/services.
 *
 * Las dependencias se inyectan para probar sin red; deps.ts conecta las reales.
 */
import type { FareQuote, ResolvedPlace, RouteEstimate } from "@/lib/geo/types";
import { assertTestPanelEnabled, isTestPassengerPhone, type EnvLike } from "./guard";

export type PanelPoint = { name: string; lat: number; lng: number };

export type QuoteInput = {
  pickup: PanelPoint;
  dropoff: PanelPoint;
  /** Distancia manual (km): sustituye al proveedor de rutas. */
  manualDistanceKm?: number | null;
  /** Duración manual (min); obligatoria junto con la distancia manual. */
  manualDurationMin?: number | null;
  /** Tarifa manual (COP): sustituye a la del motor de tarifas. */
  manualFare?: number | null;
};

export type QuoteResult =
  | {
      ok: true;
      route: RouteEstimate | null;
      routeSource: "provider" | "manual" | "none";
      quote: FareQuote;
      fareSource: "engine" | "manual";
      notes: string[];
    }
  | { ok: false; error: string; needsManual: boolean; notes: string[] };

export type TripRow = {
  id: string;
  status: string;
  passenger_phone: string;
  pickup_label: string | null;
  pickup_neighborhood: string | null;
  dropoff_label: string | null;
  quoted_fare: number | null;
  final_fare: number | null;
  distance_meters: number | null;
  driver_id: string | null;
  created_at: string;
  assigned_at?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  cancelled_at?: string | null;
};

export type DriverSummary = {
  id: string;
  document_id: string | null;
  full_name: string | null;
  is_available: boolean | null;
  last_location_at: string | null;
};

export type TestPanelDeps = {
  env?: EnvLike;
  now: () => Date;
  estimateRoute: (origin: { lat: number; lng: number }, destination: { lat: number; lng: number }) => Promise<RouteEstimate>;
  calculateFare: (route: RouteEstimate, context: { pickupLat: number; pickupLng: number; pickupLabel?: string }) => Promise<FareQuote>;
  offerTripToDrivers: (
    passengerPhone: string,
    pickupNeighborhood: string,
    details: { pickup: ResolvedPlace; dropoff?: ResolvedPlace; route?: RouteEstimate; quote?: FareQuote },
  ) => Promise<unknown>;
  findTripCreatedSince: (passengerPhone: string, since: Date) => Promise<TripRow | null>;
  getTripRow: (tripId: string) => Promise<TripRow | null>;
  getDriver: (driverId: string) => Promise<DriverSummary | null>;
  /** Conductores que hoy ven la oferta en WhatXia Driver (regla de /api/driver/services). */
  listOfferAudience: (tripId: string) => Promise<DriverSummary[]>;
  listExcludedDriverIds: (tripId: string) => Promise<string[]>;
  cancelTripAsPassenger: (passengerPhone: string, tripId: string) => Promise<unknown>;
  listTestTrips: (phones: readonly string[], limit: number) => Promise<TripRow[]>;
};

const IBAGUE_BOUNDS = { minLat: 4.3, maxLat: 4.6, minLng: -75.35, maxLng: -75.05 };

function validPoint(p: PanelPoint | undefined): p is PanelPoint {
  return (
    !!p &&
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    p.lat >= IBAGUE_BOUNDS.minLat &&
    p.lat <= IBAGUE_BOUNDS.maxLat &&
    p.lng >= IBAGUE_BOUNDS.minLng &&
    p.lng <= IBAGUE_BOUNDS.maxLng
  );
}

const positive = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Cotización sin motor (solo tarifa manual). createTrip usa amount y currency;
 * el desglose queda en cero y se marca en notes.
 */
export function manualFareQuote(amount: number, route: RouteEstimate | null): FareQuote {
  return {
    amount: Math.round(amount),
    currency: "COP",
    distanceKm: route ? route.distanceMeters / 1000 : 0,
    durationMin: route ? Math.round(route.durationSeconds / 60) : 0,
    breakdown: {
      flagDrop: 0,
      distanceComponent: 0,
      waitComponent: 0,
      officialRaw: 0,
      officialFare: Math.round(amount),
      minimumApplied: false,
      surchargeNight: 0,
      surchargeSundayHoliday: 0,
      surchargeAirport: 0,
      surchargeWhatxia: 0,
      base: 0,
      timeComponent: 0,
      raw: 0,
    },
  };
}

export async function quoteTestTrip(input: QuoteInput, deps: TestPanelDeps): Promise<QuoteResult> {
  assertTestPanelEnabled(deps.env);
  const notes: string[] = [];
  if (!validPoint(input.pickup) || !validPoint(input.dropoff)) {
    return { ok: false, error: "Origen y destino deben ser coordenadas dentro de Ibagué.", needsManual: false, notes };
  }

  let route: RouteEstimate | null = null;
  let routeSource: "provider" | "manual" | "none" = "none";
  if (positive(input.manualDistanceKm)) {
    if (!positive(input.manualDurationMin)) {
      return { ok: false, error: "Con distancia manual indica también la duración (min).", needsManual: true, notes };
    }
    route = {
      distanceMeters: Math.round(input.manualDistanceKm * 1000),
      durationSeconds: Math.round(input.manualDurationMin * 60),
    };
    routeSource = "manual";
  } else {
    try {
      route = await deps.estimateRoute(input.pickup, input.dropoff);
      routeSource = "provider";
    } catch (error) {
      notes.push(`Proveedor de rutas no disponible: ${errorText(error)}`);
    }
  }

  let quote: FareQuote | null = null;
  if (route) {
    try {
      quote = await deps.calculateFare(route, {
        pickupLat: input.pickup.lat,
        pickupLng: input.pickup.lng,
        pickupLabel: input.pickup.name,
      });
    } catch (error) {
      notes.push(`Motor de tarifas: ${errorText(error)}`);
    }
  }

  if (positive(input.manualFare)) {
    if (quote) notes.push(`Tarifa del motor ${quote.amount} COP sustituida por la manual.`);
    else notes.push("Tarifa manual sin desglose del motor.");
    return { ok: true, route, routeSource, quote: manualFareQuote(input.manualFare, route), fareSource: "manual", notes };
  }
  if (!quote) {
    return {
      ok: false,
      error: "Sin proveedor de rutas: indica distancia y duración, o una tarifa manual.",
      needsManual: true,
      notes,
    };
  }
  return { ok: true, route, routeSource, quote, fareSource: "engine", notes };
}

function toPlace(p: PanelPoint): ResolvedPlace {
  return { placeId: null, name: p.name, address: `${p.name} (prueba staging)`, location: { lat: p.lat, lng: p.lng } };
}

export type CreateResult =
  | { ok: true; trip: TripRow; quote: QuoteResult & { ok: true } }
  | { ok: false; error: string; quote?: QuoteResult };

export async function createTestService(
  input: QuoteInput & { passengerPhone: string },
  deps: TestPanelDeps,
): Promise<CreateResult> {
  assertTestPanelEnabled(deps.env);
  const phone = input.passengerPhone.replace(/\D/g, "");
  if (!isTestPassengerPhone(phone)) {
    return { ok: false, error: "Solo se permiten pasajeros de prueba (573000000091–573000000099)." };
  }
  const quote = await quoteTestTrip(input, deps);
  if (!quote.ok) return { ok: false, error: quote.error, quote };

  const since = new Date(deps.now().getTime() - 5_000);
  await deps.offerTripToDrivers(phone, input.pickup.name, {
    pickup: toPlace(input.pickup),
    dropoff: toPlace(input.dropoff),
    ...(quote.route ? { route: quote.route } : {}),
    quote: quote.quote,
  });
  const trip = await deps.findTripCreatedSince(phone, since);
  if (!trip) {
    return {
      ok: false,
      quote,
      error:
        "El despacho no creó el viaje: no había conductores disponibles en la ciudad o el origen no pertenece a una ciudad habilitada (ver logs [dispatch:diag]).",
    };
  }
  return { ok: true, trip, quote };
}

export type ServiceStatus = {
  trip: TripRow;
  assignedDriver: DriverSummary | null;
  /** Solo en SEARCHING: conductores que ven la oferta en la app ahora mismo. */
  offerAudience: DriverSummary[];
  excludedDriverIds: string[];
};

async function requireTestTrip(tripId: string, deps: TestPanelDeps): Promise<TripRow> {
  if (!/^[0-9a-f-]{36}$/i.test(tripId)) throw new Error("Identificador de viaje inválido.");
  const trip = await deps.getTripRow(tripId);
  if (!trip) throw new Error("El viaje no existe.");
  if (!isTestPassengerPhone(trip.passenger_phone)) {
    throw new Error("El viaje no pertenece a un pasajero de prueba del panel.");
  }
  return trip;
}

export async function getTestServiceStatus(tripId: string, deps: TestPanelDeps): Promise<ServiceStatus> {
  assertTestPanelEnabled(deps.env);
  const trip = await requireTestTrip(tripId, deps);
  const [assignedDriver, offerAudience, excludedDriverIds] = await Promise.all([
    trip.driver_id ? deps.getDriver(trip.driver_id) : Promise.resolve(null),
    trip.status === "SEARCHING" ? deps.listOfferAudience(trip.id) : Promise.resolve([]),
    deps.listExcludedDriverIds(trip.id),
  ]);
  return { trip, assignedDriver, offerAudience, excludedDriverIds };
}

export async function cancelTestService(tripId: string, deps: TestPanelDeps): Promise<{ ok: boolean; status: string }> {
  assertTestPanelEnabled(deps.env);
  const trip = await requireTestTrip(tripId, deps);
  if (trip.status === "CANCELLED" || trip.status === "COMPLETED") return { ok: false, status: trip.status };
  await deps.cancelTripAsPassenger(trip.passenger_phone, trip.id);
  const after = await deps.getTripRow(trip.id);
  return { ok: after?.status === "CANCELLED", status: after?.status ?? "desconocido" };
}

export async function listTestHistory(deps: TestPanelDeps, limit = 25) {
  assertTestPanelEnabled(deps.env);
  const { TEST_PASSENGER_PHONES } = await import("./guard");
  return deps.listTestTrips(TEST_PASSENGER_PHONES, limit);
}
