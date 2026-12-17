import { NextResponse } from "next/server";
import { withDriverAuth } from "@/lib/driver-app/http";
import { getPickupCodeState, isPickupCodeEnabled } from "@/lib/driver-app/pickup-code";
import { toDriverProfileView, toDriverTripView } from "@/lib/driver-app/views";
import { findActiveTripForDriverId } from "@/lib/trips";

/**
 * GET /api/driver/me — perfil, vehículo, documentos, acceso, viaje activo
 * y flags de funcionalidad. La app lo llama al abrir para recuperar un viaje.
 */
export const GET = withDriverAuth("me", async (_request, auth) => {
  const active = await findActiveTripForDriverId(auth.driverId);
  const pickup = active ? await getPickupCodeState(active.id) : null;
  return NextResponse.json({
    driver: toDriverProfileView(auth.driver),
    active_trip: active
      ? {
          ...toDriverTripView(active),
          requires_pickup_code: Boolean(pickup?.required && !pickup.verified),
        }
      : null,
    features: { pickup_code: isPickupCodeEnabled() },
    environment: process.env.WHATXIA_ENV ?? "production",
  });
});
