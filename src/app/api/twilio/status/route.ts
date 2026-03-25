import { NextRequest, NextResponse } from "next/server";

import { verifyTwilioRouteSecret } from "@/lib/twilio-route";

function tryParseInteger(value: string | null): number {
  if (!value) return 0;

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.floor(parsed);
}

function shouldGenerateFallbackCallEndedEvent(callStatus: string, durationSeconds: number): boolean {
  const normalized = callStatus.trim().toLowerCase();
  if (["busy", "failed", "no-answer", "canceled"].includes(normalized)) {
    return true;
  }

  return normalized === "completed" && durationSeconds === 0;
}

async function triggerCallEndedWebhook(
  request: NextRequest,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; status: number; body: string }> {
  const headers: HeadersInit = {
    "content-type": "application/json",
  };

  const webhookSecret = process.env.N8N_WEBHOOK_SECRET?.trim();
  if (webhookSecret) {
    headers["x-webhook-secret"] = webhookSecret;
  }

  const response = await fetch(new URL("/api/webhooks/call-ended", request.url), {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    cache: "no-store",
  });

  return {
    ok: response.ok,
    status: response.status,
    body: await response.text(),
  };
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!verifyTwilioRouteSecret(request)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const formData = await request.formData();
    const callStatusValue = formData.get("CallStatus");
    const toValue = formData.get("To");
    const durationValue = formData.get("CallDuration");
    const callSidValue = formData.get("CallSid");

    const callStatus = typeof callStatusValue === "string" ? callStatusValue.trim() : "";
    const toNumber = typeof toValue === "string" ? toValue.trim() : "";
    const callSid = typeof callSidValue === "string" ? callSidValue.trim() : "";
    const durationSeconds = typeof durationValue === "string" ? tryParseInteger(durationValue.trim()) : 0;

    if (!callStatus) {
      return NextResponse.json({ ok: false, error: "Missing CallStatus" }, { status: 400 });
    }

    if (!toNumber) {
      return NextResponse.json({ ok: false, error: "Missing To number" }, { status: 400 });
    }

    if (!shouldGenerateFallbackCallEndedEvent(callStatus, durationSeconds)) {
      return NextResponse.json({
        ok: true,
        ignored: true,
        reason: "Call status does not require fallback call-ended generation",
      });
    }

    const payload = {
      call_date: new Date().toISOString(),
      to_number: toNumber,
      call_duration: durationSeconds,
      call_status: callStatus,
      answered: durationSeconds > 0,
      call_report: {
        summary:
          durationSeconds > 0
            ? `Twilio call completed without media bridge transcript (duration ${durationSeconds}s).`
            : `Twilio call ended with status ${callStatus}.`,
        transcript: "",
        recording_url: null,
        extracted_variables: {},
      },
      raw_payload: {
        provider: "twilio",
        call_sid: callSid || null,
        status_callback: Object.fromEntries(formData.entries()),
      },
    };

    const result = await triggerCallEndedWebhook(request, payload);
    if (!result.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: "Fallback call-ended webhook failed",
          status: result.status,
          body: result.body.slice(0, 600),
        },
        { status: 502 },
      );
    }

    return NextResponse.json({
      ok: true,
      fallbackTriggered: true,
      twilioStatus: callStatus,
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Unable to process Twilio status callback",
      },
      { status: 500 },
    );
  }
}
