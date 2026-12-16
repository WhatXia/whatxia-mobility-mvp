import { NextResponse } from "next/server";
import { withDriverAuth } from "@/lib/driver-app/http";
import { isEarningsPeriod } from "@/lib/driver-app/periods";
import { getDriverEarnings } from "@/lib/driver-app/service";

/** GET /api/driver/earnings?period=day|week|month — producción en hora de Colombia. */
export const GET = withDriverAuth("earnings", async (request, auth) => {
  const period = request.nextUrl.searchParams.get("period") ?? "day";
  if (!isEarningsPeriod(period)) {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  return NextResponse.json(await getDriverEarnings(auth.driverId, period));
});
