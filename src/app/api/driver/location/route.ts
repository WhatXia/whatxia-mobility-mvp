import { NextResponse } from "next/server";
import { readJson, withDriverAuth } from "@/lib/driver-app/http";
import { updateDriverAppLocation } from "@/lib/driver-app/service";

/**
 * POST /api/driver/location { lat, lng, accuracy_m?, recorded_at? }
 * Reemplaza las RPC update_driver_location (llamables con la llave anónima).
 */
export const POST = withDriverAuth("location", async (request, auth) => {
  const body = await readJson(request);
  if (!body) {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  const result = await updateDriverAppLocation(auth.driverId, {
    lat: body.lat,
    lng: body.lng,
    accuracy_m: body.accuracy_m,
    recorded_at: body.recorded_at,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.reason }, { status: result.httpStatus });
  }
  return NextResponse.json(result);
});
