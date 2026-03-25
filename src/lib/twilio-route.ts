import { timingSafeEqual } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";

function secretsMatch(expected: string, incoming: string | null): boolean {
  if (!incoming) return false;

  const expectedBuffer = Buffer.from(expected);
  const incomingBuffer = Buffer.from(incoming);
  if (expectedBuffer.length !== incomingBuffer.length) return false;

  return timingSafeEqual(expectedBuffer, incomingBuffer);
}

export function verifyTwilioRouteSecret(request: NextRequest): boolean {
  const sharedSecret = process.env.TWILIO_ROUTE_SECRET;
  if (sharedSecret === undefined) return true;

  const normalizedSecret = sharedSecret.trim();
  if (!normalizedSecret) return false;

  const queryToken = request.nextUrl.searchParams.get("token");
  const headerToken = request.headers.get("x-twilio-route-secret");
  return secretsMatch(normalizedSecret, queryToken) || secretsMatch(normalizedSecret, headerToken);
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function twimlResponse(xml: string, init?: ResponseInit): NextResponse {
  return new NextResponse(xml, {
    ...init,
    headers: {
      "content-type": "text/xml; charset=utf-8",
      ...(init?.headers ?? {}),
    },
  });
}
