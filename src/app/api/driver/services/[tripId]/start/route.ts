import { NextResponse } from "next/server";
import { handleDriverAppStart } from "@/lib/dispatch";
import { readJson, withDriverAuth } from "@/lib/driver-app/http";

/**
 * El conductor inicia el viaje (DRIVER_ARRIVED → IN_PROGRESS).
 * Body opcional { pickup_code } — exigido solo con TRIP_PICKUP_CODE=on y si
 * el viaje tiene código emitido. No envía WhatsApp al conductor.
 */
export const POST = withDriverAuth(
  "services/start",
  async (request, auth, context: { params: Promise<{ tripId: string }> }) => {
    const { tripId: rawTripId } = await context.params;
    const tripId = rawTripId?.trim() ?? "";
    if (!tripId) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const body = request.headers.get("content-type")?.includes("application/json")
      ? await readJson(request)
      : null;
    const result = await handleDriverAppStart(auth.driverId, tripId, body?.pickup_code);
    if (!result.ok) {
      if ("reason" in result) {
        return NextResponse.json(
          { error: result.reason, reason: result.reason, attempts_left: result.attempts_left },
          { status: result.httpStatus },
        );
      }
      const error =
        result.httpStatus === 404 ? "Not found" : result.httpStatus === 403 ? "Forbidden" : "Conflict";
      return NextResponse.json({ error }, { status: result.httpStatus });
    }

    return NextResponse.json({ ok: true, trip_id: result.trip_id, status: result.status });
  },
);
