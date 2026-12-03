// app/api/logout/route.ts
// Clears the session cookie and returns the user to the landing page.

import { NextRequest, NextResponse } from "next/server";

export async function GET(req: NextRequest) {
  const response = NextResponse.redirect(new URL("/", req.url));
  response.cookies.delete("poe_access_token");
  return response;
}
