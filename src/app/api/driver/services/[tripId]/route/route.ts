import { NextResponse } from "next/server";
import { withDriverAuth } from "@/lib/driver-app/http";
import { getDriverRoute } from "@/lib/driver-app/route";

/**
 * GET /api/driver/services/:tripId/route?lat=&lng=
 * Ruta desde la posición del conductor hasta la recogida o el destino.
 */
export const GET = withDriverAuth(
  "services/route",
  async (request, auth, context: { params: Promise<{ tripId: string }> }) => {
    const { tripId } = await context.params;
    const params = request.nextUrl.searchParams;
    const result = await getDriverRoute(auth.driverId, tripId?.trim() ?? "", {
      lat: Number(params.get("lat")),
      lng: Number(params.get("lng")),
    });
    if (!result.ok) {
      return NextResponse.json({ error: result.reason, reason: result.reason }, { status: result.httpStatus });
    }
    return NextResponse.json(result);
  },
);
