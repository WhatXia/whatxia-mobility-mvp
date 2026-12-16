import { NextRequest, NextResponse } from "next/server";
import { authenticateDriverAppBearer } from "@/lib/driver-auth-session";
import { handleDriverAppFinish } from "@/lib/dispatch";

/**
 * El conductor finaliza el viaje.
 * Liquida la tarifa final con el mismo Tariff Engine que el canal WhatsApp.
 * Si la liquidación falla, el viaje sigue IN_PROGRESS y se responde 500.
 */
export async function POST(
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

    const result = await handleDriverAppFinish(auth.driverId, tripId);
    if (!result.ok) {
      if (result.httpStatus === 500) {
        return NextResponse.json(
          { error: "Final fare error", reason: result.reason },
          { status: 500 },
        );
      }
      const error =
        result.httpStatus === 404
          ? "Not found"
          : result.httpStatus === 403
            ? "Forbidden"
            : "Conflict";
      return NextResponse.json({ error }, { status: result.httpStatus });
    }

    return NextResponse.json({
      ok: true,
      trip_id: result.trip_id,
      status: result.status,
      final_fare: result.final_fare,
      currency: result.currency,
    });
  } catch (error) {
    console.error("[api/driver/services/finish]", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
