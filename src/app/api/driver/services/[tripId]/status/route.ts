import { NextRequest, NextResponse } from "next/server";
import { authenticateDriverAppBearer } from "@/lib/driver-auth-session";
import { getTrip } from "@/lib/trips";

/**
 * Estado de un viaje del conductor autenticado. Solo lectura.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ tripId: string }> },
) {
  try {
    const auth = await authenticateDriverAppBearer(
      request.headers.get("authorization"),
    );

    if (!auth.ok) {
      return NextResponse.json(
        { error: auth.status === 401 ? "Unauthorized" : "Forbidden" },
        { status: auth.status },
      );
    }

    const { tripId: rawTripId } = await context.params;
    const tripId = rawTripId?.trim() ?? "";
    if (!tripId) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const trip = await getTrip(tripId);
    if (!trip) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    if (!trip.assignedDriverId || trip.assignedDriverId !== auth.driverId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    return NextResponse.json({
      ok: true,
      trip_id: trip.id,
      status: trip.status,
    });
  } catch (error) {
    console.error("[api/driver/services/status]", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
