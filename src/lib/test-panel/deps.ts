/**
 * Dependencias reales del Panel de Pruebas: solo funciones ya existentes del
 * backend. Cliente de Supabase con service role (solo servidor).
 */
import { estimateRoute } from "@/lib/geo/routes";
import { calculateFare } from "@/lib/pricing/engine";
import { listEligibleDriversForTripOffer, offerTripToDrivers } from "@/lib/dispatch";
import { cancelTripAsPassenger } from "@/lib/cancellations";
import { getTrip } from "@/lib/trips";
import { findDriverByPhone } from "@/lib/supabase/drivers";
import { listExcludedDriverIdsForTrip } from "@/lib/trip-exclusions";
import { getSupabase } from "@/lib/supabase/client";
import type { DriverSummary, TestPanelDeps, TripRow } from "./service";

const TRIP_COLUMNS =
  "id,status,passenger_phone,pickup_label,pickup_neighborhood,dropoff_label,quoted_fare,final_fare,distance_meters,driver_id,created_at,started_at,finished_at";
const DRIVER_COLUMNS = "id,document_id,full_name,is_available,last_location_at";

export function realTestPanelDeps(): TestPanelDeps {
  const db = () => getSupabase();
  return {
    now: () => new Date(),
    estimateRoute,
    calculateFare,
    offerTripToDrivers,
    cancelTripAsPassenger,
    async findTripCreatedSince(phone, since) {
      const { data, error } = await db()
        .from("trips")
        .select(TRIP_COLUMNS)
        .eq("passenger_phone", phone)
        .gte("created_at", since.toISOString())
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return (data as TripRow | null) ?? null;
    },
    async getTripRow(tripId) {
      const { data, error } = await db().from("trips").select(TRIP_COLUMNS).eq("id", tripId).maybeSingle();
      if (error) throw error;
      return (data as TripRow | null) ?? null;
    },
    async getDriver(driverId) {
      const { data, error } = await db().from("drivers").select(DRIVER_COLUMNS).eq("id", driverId).maybeSingle();
      if (error) throw error;
      return (data as DriverSummary | null) ?? null;
    },
    async listOfferAudience(tripId) {
      const trip = await getTrip(tripId);
      if (!trip || trip.status !== "SEARCHING") return [];
      // Misma llamada que listAvailableServicesForDriver (GET /api/driver/services).
      const passengerDriver = await findDriverByPhone(trip.passengerPhone);
      const eligible = await listEligibleDriversForTripOffer(trip, {
        excludePhone: trip.passengerPhone,
        excludeDriverId: passengerDriver?.id,
        quiet: true,
      });
      const ids = eligible.drivers.map((d) => d.id);
      if (ids.length === 0) return [];
      const { data, error } = await db().from("drivers").select(DRIVER_COLUMNS).in("id", ids);
      if (error) throw error;
      return (data as DriverSummary[]) ?? [];
    },
    listExcludedDriverIds: (tripId) => listExcludedDriverIdsForTrip(tripId),
    async listTestTrips(phones, limit) {
      const { data, error } = await db()
        .from("trips")
        .select(TRIP_COLUMNS)
        .in("passenger_phone", [...phones])
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data as TripRow[]) ?? [];
    },
  };
}
