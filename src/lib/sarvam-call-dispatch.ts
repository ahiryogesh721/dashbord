import { dispatchTwilioCall } from "@/lib/twilio-call-dispatch";

type SarvamDispatchInput = {
  toNumber: string;
  customerName?: string | null;
  leadId: string;
  followUpId: string;
  appBaseUrl?: string;
};

type SarvamDispatchResult = {
  requestId: string | null;
  raw: unknown;
};

function getRequiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }

  return value;
}

function resolveDispatchUrl(): string {
  const directUrl = process.env.SARVAM_CALL_DISPATCH_URL?.trim();
  if (directUrl) return directUrl;

  const baseUrl = process.env.SARVAM_CALL_BASE_URL?.trim();
  if (baseUrl) return `${baseUrl.replace(/\/$/, "")}/api/v1/calls/dispatch`;

  return "";
}

function resolveFromNumberId(): number | null {
  const rawFromNumberId = process.env.SARVAM_CALL_FROM_NUMBER_ID?.trim();
  if (!rawFromNumberId) return null;

  const parsed = Number(rawFromNumberId);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
    throw new Error("SARVAM_CALL_FROM_NUMBER_ID must be an integer");
  }

  return parsed;
}

function resolveAuthHeaderValue(apiKey: string): string {
  const scheme = process.env.SARVAM_CALL_AUTH_SCHEME?.trim();
  if (!scheme) return apiKey;
  return `${scheme} ${apiKey}`;
}

function resolveApiKey(): string {
  const providerSpecificKey = process.env.SARVAM_CALL_API_KEY?.trim();
  if (providerSpecificKey) return providerSpecificKey;

  return getRequiredEnv("SARVAM_API_KEY");
}

function tryParseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

function pickRequestId(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;

  const record = data as Record<string, unknown>;
  if (typeof record.request_id === "string" && record.request_id.trim()) return record.request_id;
  if (typeof record.call_id === "string" && record.call_id.trim()) return record.call_id;
  if (typeof record.id === "string" && record.id.trim()) return record.id;
  return null;
}

export async function dispatchSarvamCall(input: SarvamDispatchInput): Promise<SarvamDispatchResult> {
  const dispatchUrl = resolveDispatchUrl();
  if (!dispatchUrl) {
    const appBaseUrl = input.appBaseUrl?.trim();
    if (!appBaseUrl) {
      throw new Error(
        "Missing app base URL for Twilio dispatch fallback. Provide the current request origin when dispatching calls.",
      );
    }

    return dispatchTwilioCall({
      toNumber: input.toNumber,
      customerName: input.customerName,
      leadId: input.leadId,
      followUpId: input.followUpId,
      appBaseUrl,
    });
  }

  const apiKey = resolveApiKey();
  const authHeaderName = process.env.SARVAM_CALL_AUTH_HEADER?.trim() || "api-subscription-key";
  const agentId = getRequiredEnv("SARVAM_CALL_AGENT_ID");
  const fromNumberId = resolveFromNumberId();

  const payload: Record<string, unknown> = {
    agent_id: agentId,
    to_number: input.toNumber,
    call_context: {
      name: input.customerName ?? "Lead",
      lead_id: input.leadId,
      follow_up_id: input.followUpId,
    },
  };

  if (fromNumberId !== null) {
    payload.from_number_id = fromNumberId;
  }

  const response = await fetch(dispatchUrl, {
    method: "POST",
    headers: {
      [authHeaderName]: resolveAuthHeaderValue(apiKey),
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  const text = await response.text();
  const json = text ? tryParseJson(text) : null;

  if (!response.ok) {
    throw new Error(`Sarvam call dispatch failed (${response.status}): ${text}`);
  }

  return {
    requestId: pickRequestId(json),
    raw: json ?? text,
  };
}
