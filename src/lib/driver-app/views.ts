/**
 * Vistas (DTO) que la app del conductor recibe. Nunca exponen password_hash,
 * teléfonos de pasajeros ni campos internos del panel.
 */

import { resolveOfferOrigin } from "@/lib/booking/intent";
import {
  getDriverDisplayName,
  getDriverFullName,
  type DriverRow,
} from "@/lib/supabase/drivers";
import type { Trip } from "@/lib/trips";

export type DriverDocumentType = "soat" | "techno" | "license" | "operation";
export type DriverDocumentState = "valid" | "expiring" | "expired" | "missing";

export type DriverDocumentView = {
  type: DriverDocumentType;
  label: string;
  expires_at: string | null;
  state: DriverDocumentState;
};

export type DriverAccessState =
  | "ACTIVE"
  | "INACTIVE"
  | "DOCUMENTS_BLOCKED"
  | "SUSPENDED";

export type DriverProfileView = {
  id: string;
  display_name: string;
  full_name: string;
  document_id_masked: string | null;
  phone_masked: string;
  email: string | null;
  city: string | null;
  referral_code: string | null;
  photo_url: string | null;
  is_available: boolean;
  access: {
    state: DriverAccessState;
    can_go_online: boolean;
    blocked_reason: string | null;
    suspended_until: string | null;
  };
  vehicle: {
    plate: string;
    brand: string | null;
    model: string | null;
    color: string | null;
    year: number | null;
  };
  documents: DriverDocumentView[];
};

const EXPIRING_DAYS = 15;

function mask(value: string, visible = 4): string {
  const clean = value.trim();
  if (clean.length <= visible) return clean;
  return `${"•".repeat(Math.min(6, clean.length - visible))}${clean.slice(-visible)}`;
}

export function documentState(
  expiresAt: string | null,
  now: Date = new Date(),
): DriverDocumentState {
  if (!expiresAt) return "missing";
  const time = Date.parse(expiresAt);
  if (Number.isNaN(time)) return "missing";
  if (time < now.getTime()) return "expired";
  if (time - now.getTime() <= EXPIRING_DAYS * 24 * 60 * 60_000) return "expiring";
  return "valid";
}

export function driverAccess(
  driver: DriverRow,
  now: Date = new Date(),
): DriverProfileView["access"] {
  const suspended =
    driver.suspended_until != null &&
    Date.parse(driver.suspended_until) > now.getTime();

  let state: DriverAccessState = "ACTIVE";
  if (driver.status !== "active") state = "INACTIVE";
  else if (driver.documents_blocked) state = "DOCUMENTS_BLOCKED";
  else if (suspended) state = "SUSPENDED";

  return {
    state,
    can_go_online: state === "ACTIVE",
    blocked_reason: driver.documents_blocked
      ? driver.documents_blocked_reason ?? "Documentos vencidos"
      : null,
    suspended_until: suspended ? driver.suspended_until : null,
  };
}

export function toDriverProfileView(
  driver: DriverRow,
  now: Date = new Date(),
): DriverProfileView {
  const docs: [DriverDocumentType, string, string | null][] = [
    ["soat", "SOAT", driver.soat_expires_at],
    ["techno", "Revisión técnico-mecánica", driver.techno_expires_at],
    ["license", "Licencia de conducción", driver.license_expires_at],
    ["operation", "Tarjeta de operación", driver.operation_expires_at],
  ];

  return {
    id: driver.id,
    display_name: getDriverDisplayName(driver),
    full_name: getDriverFullName(driver),
    document_id_masked: driver.document_id ? mask(driver.document_id) : null,
    phone_masked: mask(driver.phone),
    email: driver.email,
    city: driver.city,
    referral_code: driver.referral_code,
    photo_url:
      (driver as DriverRow & { photo_url?: string | null }).photo_url ?? null,
    is_available: driver.is_available,
    access: driverAccess(driver, now),
    vehicle: {
      plate: driver.plate,
      brand: driver.vehicle_brand,
      model: driver.vehicle_model,
      color: driver.vehicle_color,
      year: driver.vehicle_year,
    },
    documents: docs.map(([type, label, expires]) => ({
      type,
      label,
      expires_at: expires,
      state: documentState(expires, now),
    })),
  };
}

export type DriverTripView = {
  trip_id: string;
  status: Trip["status"];
  pickup: { label: string; lat: number | null; lng: number | null };
  dropoff: { label: string | null; lat: number | null; lng: number | null };
  distance_meters: number | null;
  duration_seconds: number | null;
  quoted_fare: number | null;
  final_fare: number | null;
  currency: string;
  eta_minutes: number | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string | null;
};

export function toDriverTripView(trip: Trip): DriverTripView {
  const dropoff = trip.dropoffLabel?.trim() ?? "";
  return {
    trip_id: trip.id,
    status: trip.status,
    pickup: {
      label: resolveOfferOrigin(trip.pickupNeighborhood, trip.pickupLabel),
      lat: trip.pickupLat,
      lng: trip.pickupLng,
    },
    dropoff: {
      label: dropoff.length > 0 ? dropoff : null,
      lat: trip.dropoffLat,
      lng: trip.dropoffLng,
    },
    distance_meters: trip.distanceMeters,
    duration_seconds: trip.durationSeconds,
    quoted_fare: trip.quotedFare,
    final_fare: trip.finalFare,
    currency: trip.currency,
    eta_minutes: trip.etaMinutes,
    started_at: trip.startedAt,
    finished_at: trip.finishedAt,
    created_at: trip.createdAt,
  };
}

/** Valor que cuenta como producción: final_fare; si no hay, la cotización. */
export function tripEarningAmount(trip: Trip): number {
  return trip.finalFare ?? trip.quotedFare ?? 0;
}
