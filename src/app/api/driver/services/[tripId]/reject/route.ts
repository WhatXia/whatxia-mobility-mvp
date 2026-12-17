import { NextResponse } from "next/server";
import { readJson, withDriverAuth } from "@/lib/driver-app/http";
import { rejectServiceOffer } from "@/lib/driver-app/offers";

/**
 * POST /api/driver/services/:tripId/reject  { reason?: "rejected" | "timeout" }
 * Registra el rechazo (o el vencimiento) y deja de ofrecer el viaje a este conductor.
 */
export const POST = withDriverAuth(
  "services/reject",
  async (request, auth, context: { params: Promise<{ tripId: string }> }) => {
    const { tripId } = await context.params;
    const body = request.headers.get("content-type")?.includes("application/json")
      ? await readJson(request)
      : null;
    const result = await rejectServiceOffer(auth.driverId, tripId?.trim() ?? "", body?.reason);
    if (!result.ok) {
      return NextResponse.json({ error: result.reason, reason: result.reason }, { status: result.httpStatus });
    }
    return NextResponse.json(result);
  },
);
