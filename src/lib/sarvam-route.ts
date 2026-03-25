import { timingSafeEqual } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";

import { SarvamApiError, statusCodeFromSarvamError } from "@/lib/sarvam";

type RouteErrorOptions = {
  invalidBodyMessage?: string;
};

function secretsMatch(expected: string, incoming: string | null): boolean {
  if (!incoming) return false;

  const expectedBuffer = Buffer.from(expected);
  const incomingBuffer = Buffer.from(incoming);
  if (expectedBuffer.length !== incomingBuffer.length) return false;

  return timingSafeEqual(expectedBuffer, incomingBuffer);
}

export function verifySarvamRouteSecret(request: NextRequest): boolean {
  const sharedSecret = process.env.SARVAM_ROUTE_SECRET;
  if (sharedSecret === undefined) return true;

  const normalizedSecret = sharedSecret.trim();
  if (!normalizedSecret) return false;

  const authorization = request.headers.get("authorization");
  const bearer = authorization?.startsWith("Bearer ") ? authorization.slice(7) : null;
  const xSecret = request.headers.get("x-sarvam-secret");

  return secretsMatch(normalizedSecret, bearer) || secretsMatch(normalizedSecret, xSecret);
}

export function sarvamRouteErrorResponse(error: unknown, options?: RouteErrorOptions): NextResponse {
  if (error instanceof SyntaxError) {
    return NextResponse.json(
      {
        ok: false,
        error: options?.invalidBodyMessage ?? "Invalid request body",
      },
      { status: 400 },
    );
  }

  if (error instanceof ZodError) {
    return NextResponse.json(
      {
        ok: false,
        error: options?.invalidBodyMessage ?? "Invalid request body",
        details: error.flatten(),
      },
      { status: 400 },
    );
  }

  if (error instanceof SarvamApiError) {
    const detailText = error.responseBody?.trim();
    return NextResponse.json(
      {
        ok: false,
        error: `Sarvam API request failed at ${error.endpoint}`,
        sarvamStatus: error.status,
        details: detailText ? detailText.slice(0, 600) : null,
      },
      { status: statusCodeFromSarvamError(error.status) },
    );
  }

  const message = error instanceof Error ? error.message : "Internal server error";
  if (message.toLowerCase().includes("missing required env var")) {
    return NextResponse.json(
      {
        ok: false,
        error: "Server is not configured",
        details: message,
      },
      { status: 503 },
    );
  }

  return NextResponse.json(
    {
      ok: false,
      error: "Internal server error",
    },
    { status: 500 },
  );
}
