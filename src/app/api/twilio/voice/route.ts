import { NextRequest, NextResponse } from "next/server";

import { escapeXml, twimlResponse, verifyTwilioRouteSecret } from "@/lib/twilio-route";

function getRequiredMediaStreamUrl(): string {
  const value = process.env.TWILIO_MEDIA_STREAM_URL?.trim();
  if (!value) {
    throw new Error("Missing required env var: TWILIO_MEDIA_STREAM_URL");
  }

  return value;
}

async function readCallMetadata(request: NextRequest): Promise<{
  callSid: string | null;
  toNumber: string | null;
  fromNumber: string | null;
}> {
  if (request.method === "GET") {
    return {
      callSid: request.nextUrl.searchParams.get("CallSid"),
      toNumber: request.nextUrl.searchParams.get("To"),
      fromNumber: request.nextUrl.searchParams.get("From"),
    };
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("application/x-www-form-urlencoded")) {
    return {
      callSid: request.nextUrl.searchParams.get("CallSid"),
      toNumber: request.nextUrl.searchParams.get("To"),
      fromNumber: request.nextUrl.searchParams.get("From"),
    };
  }

  const formData = await request.formData();
  const callSid = formData.get("CallSid");
  const toNumber = formData.get("To");
  const fromNumber = formData.get("From");

  return {
    callSid: typeof callSid === "string" && callSid.trim() ? callSid.trim() : request.nextUrl.searchParams.get("CallSid"),
    toNumber: typeof toNumber === "string" && toNumber.trim() ? toNumber.trim() : request.nextUrl.searchParams.get("To"),
    fromNumber:
      typeof fromNumber === "string" && fromNumber.trim() ? fromNumber.trim() : request.nextUrl.searchParams.get("From"),
  };
}

async function handleVoiceWebhook(request: NextRequest): Promise<NextResponse> {
  if (!verifyTwilioRouteSecret(request)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const streamUrl = getRequiredMediaStreamUrl();
    const callMetadata = await readCallMetadata(request);
    const origin = new URL(request.url).origin;
    const search = request.nextUrl.searchParams;

    const callEndedUrl = `${origin}/api/webhooks/call-ended`;
    const assistantTurnUrl = `${origin}/api/sarvam/assistant-turn`;

    const parameterPairs: Array<[string, string | null]> = [
      ["lead_id", search.get("lead_id")],
      ["follow_up_id", search.get("follow_up_id")],
      ["customer_name", search.get("customer_name")],
      ["call_sid", callMetadata.callSid],
      ["to_number", callMetadata.toNumber],
      ["from_number", callMetadata.fromNumber],
      ["call_ended_url", callEndedUrl],
      ["assistant_turn_url", assistantTurnUrl],
    ];

    const parameters = parameterPairs
      .flatMap(([name, value]) => {
        const trimmedValue = value?.trim();
        if (!trimmedValue) return [];

        return [`<Parameter name="${escapeXml(name)}" value="${escapeXml(trimmedValue)}" />`];
      })
      .join("");

    const xml =
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<Response><Connect><Stream url="${escapeXml(streamUrl)}">${parameters}</Stream></Connect></Response>`;

    return twimlResponse(xml);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to create TwiML";
    return NextResponse.json({ ok: false, error: message }, { status: 503 });
  }
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  return handleVoiceWebhook(request);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  return handleVoiceWebhook(request);
}
