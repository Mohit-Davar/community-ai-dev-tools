import { searchPages } from "@/lib/api";
import { NextResponse, type NextRequest } from "next/server";

/** Lets the browser search without knowing where the documentation API is. */
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams.get("q")?.trim().slice(0, 200);
  const audience = request.nextUrl.searchParams.get("audience") ?? undefined;
  if (!q) {
    return NextResponse.json({ results: [] });
  }
  try {
    return NextResponse.json({ results: await searchPages(q, audience) });
  } catch (error) {
    console.error("Search failed:", error);
    return NextResponse.json({ error: "Search unavailable" }, { status: 502 });
  }
}
