import { fetchGoogleJsonWithRetry, GoogleMapsError } from "@/lib/geo/client";
import {
  GoogleMapsConfigError,
  isMapboxExperimentalEnabled,
} from "@/lib/geo/config";
import { estimateRouteWithMapbox } from "@/lib/geo/mapbox-directions";
import type { GeoPoint, RouteEstimate } from "@/lib/geo/types";

type ComputeRoutesResponse = {
  routes?: Array<{
    distanceMeters?: number;
    duration?: string;
    polyline?: { encodedPolyline?: string };
  }>;
  error?: { message?: string; status?: string };
};

function parseDurationSeconds(duration: string | undefined): number {
  if (!duration) {
    return 0;
  }
  // Routes API: "123s" or "123.5s"
  const match = duration.match(/^([\d.]+)s$/);
  if (!match) {
    return 0;
  }
  return Math.round(Number(match[1]));
}

function mapRoute(data: ComputeRoutesResponse): RouteEstimate {
  const route = data.routes?.[0];
  if (!route || route.distanceMeters === undefined) {
    throw new GoogleMapsError("Routes API no devolvió una ruta válida");
  }

  return {
    distanceMeters: route.distanceMeters,
    durationSeconds: parseDurationSeconds(route.duration),
    polylineEncoded: route.polyline?.encodedPolyline,
  };
}

async function computeRoutes(
  origin: GeoPoint,
  destination: GeoPoint,
  routingPreference: "TRAFFIC_AWARE" | "TRAFFIC_UNAWARE",
): Promise<RouteEstimate> {
  const body = {
    origin: {
      location: {
        latLng: { latitude: origin.lat, longitude: origin.lng },
      },
    },
    destination: {
      location: {
        latLng: {
          latitude: destination.lat,
          longitude: destination.lng,
        },
      },
    },
    travelMode: "DRIVE",
    routingPreference,
    languageCode: "es",
  };

  const data = await fetchGoogleJsonWithRetry<ComputeRoutesResponse>(
    "https://routes.googleapis.com/directions/v2:computeRoutes",
    {
      method: "POST",
      headers: {
        "X-Goog-FieldMask":
          "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline",
      },
      body,
      includeKeyInQuery: false,
    },
  );

  return mapRoute(data);
}

function isRequestRejected(error: unknown): boolean {
  return (
    error instanceof GoogleMapsError &&
    (error.status === 400 || error.status === 401 || error.status === 403)
  );
}

/**
 * Camino Google (producción). TRAFFIC_AWARE y fallback UNAWARE.
 */
export async function estimateRouteWithGoogle(
  origin: GeoPoint,
  destination: GeoPoint,
): Promise<RouteEstimate> {
  try {
    return await computeRoutes(origin, destination, "TRAFFIC_AWARE");
  } catch (error) {
    // Sin llave, llave rechazada o API no habilitada: el reintento UNAWARE
    // fallaría igual y solo suma latencia y cobro.
    if (error instanceof GoogleMapsConfigError || isRequestRejected(error)) {
      throw error;
    }
    console.warn("[geo:routes] TRAFFIC_AWARE falló, reintento UNAWARE", {
      reason: error instanceof Error ? error.message : String(error),
    });
    return computeRoutes(origin, destination, "TRAFFIC_UNAWARE");
  }
}

/**
 * Estima ruta en auto. Default: Google.
 * GEO_EXPERIMENTAL_PROVIDER=mapbox intenta Directions y cae a Google.
 */
export async function estimateRoute(
  origin: GeoPoint,
  destination: GeoPoint,
): Promise<RouteEstimate> {
  if (isMapboxExperimentalEnabled()) {
    try {
      return await estimateRouteWithMapbox(origin, destination);
    } catch (error) {
      console.warn("[geo:routes] Mapbox experimental falló; fallback Google", {
        reason: error instanceof Error ? error.message : "error",
      });
    }
  }
  return estimateRouteWithGoogle(origin, destination);
}

/** Parseo puro para certificación con fixtures. */
export function parseRoutesResponse(
  data: ComputeRoutesResponse,
): RouteEstimate {
  return mapRoute(data);
}
