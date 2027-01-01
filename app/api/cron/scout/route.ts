import { runScout } from "@/util/scout";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic"; // Ensure the route is never cached

export async function GET(request: Request) {
  console.log("CRON: Initiating /api/cron/scout...");

  // Vercel Cron sends this header when CRON_SECRET is set on the project
  const secret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");
  if (
    process.env.NODE_ENV !== "development" &&
    (!secret || authHeader !== `Bearer ${secret}`)
  ) {
    console.warn(
      secret
        ? "CRON: Unauthorized attempt. Invalid or missing authorization header."
        : "CRON: CRON_SECRET is not set; refusing to run.",
    );
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const result = await runScout("cron");
    return NextResponse.json(result);
  } catch (error: any) {
    console.error("CRON Scout Error:", error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 500 },
    );
  }
}
