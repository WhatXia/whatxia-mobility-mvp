import { NextResponse } from "next/server";
import { readJson, withDriverAuth } from "@/lib/driver-app/http";
import { setDriverAppAvailability } from "@/lib/driver-app/service";

/** POST /api/driver/availability { available: boolean } — conectarse / desconectarse. */
export const POST = withDriverAuth("availability", async (request, auth) => {
  const body = await readJson(request);
  if (!body || typeof body.available !== "boolean") {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  const result = await setDriverAppAvailability(auth.driver, body.available);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.reason, reason: result.reason, access: result.access ?? null },
      { status: result.httpStatus },
    );
  }
  return NextResponse.json(result);
});
