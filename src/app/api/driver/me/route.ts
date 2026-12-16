import { NextResponse } from "next/server";
import { withDriverAuth } from "@/lib/driver-app/http";
import { toDriverProfileView, toDriverTripView } from "@/lib/driver-app/views";
import { findActiveTripForDriverId } from "@/lib/trips";

/**
 * GET /api/driver/me — perfil, vehículo, documentos, acceso y viaje activo.
 * La app lo llama al abrir para recuperar un viaje en curso.
 */
export const GET = withDriverAuth("me", async (_request, auth) => {
  const active = await findActiveTripForDriverId(auth.driverId);
  return NextResponse.json({
    driver: toDriverProfileView(auth.driver),
    active_trip: active ? toDriverTripView(active) : null,
  });
});
