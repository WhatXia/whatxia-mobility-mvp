import { NextResponse } from "next/server";
import { withDriverAuth } from "@/lib/driver-app/http";
import { getDriverTripHistory } from "@/lib/driver-app/service";

/** GET /api/driver/trips?before=<ISO>&limit=20 — historial de viajes completados. */
export const GET = withDriverAuth("trips", async (request, auth) => {
  const params = request.nextUrl.searchParams;
  const before = params.get("before") ?? undefined;
  if (before && Number.isNaN(Date.parse(before))) {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  const limit = Number(params.get("limit") ?? "20");
  const trips = await getDriverTripHistory(auth.driverId, {
    before,
    limit: Number.isFinite(limit) ? limit : 20,
  });
  return NextResponse.json({
    trips,
    next_before: trips.length > 0 ? trips[trips.length - 1].finished_at : null,
  });
});
