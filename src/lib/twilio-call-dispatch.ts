type TwilioDispatchInput = {
  toNumber: string;
  customerName?: string | null;
  leadId: string;
  followUpId: string;
  appBaseUrl: string;
};

type TwilioDispatchResult = {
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

function tryParseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

function ensureValidMediaStreamUrl(): string {
  const streamUrl = process.env.TWILIO_MEDIA_STREAM_URL?.trim();
  if (!streamUrl) {
    throw new Error(
      "Missing required env var: TWILIO_MEDIA_STREAM_URL. Twilio dispatch mode requires a media bridge WebSocket endpoint.",
    );
  }

  if (!/^wss?:\/\//i.test(streamUrl)) {
    throw new Error("TWILIO_MEDIA_STREAM_URL must start with ws:// or wss://");
  }

  return streamUrl;
}

function buildSignedUrl(baseUrl: string, path: string, params: Record<string, string | null | undefined>): string {
  const url = new URL(path, baseUrl);

  const routeSecret = process.env.TWILIO_ROUTE_SECRET?.trim();
  if (routeSecret) {
    url.searchParams.set("token", routeSecret);
  }

  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    url.searchParams.set(key, value);
  }

  return url.toString();
}

export async function dispatchTwilioCall(input: TwilioDispatchInput): Promise<TwilioDispatchResult> {
  ensureValidMediaStreamUrl();

  const accountSid = getRequiredEnv("TWILIO_ACCOUNT_SID");
  const authToken = getRequiredEnv("TWILIO_AUTH_TOKEN");
  const fromNumber = getRequiredEnv("TWILIO_FROM_NUMBER");

  const voiceUrl = buildSignedUrl(input.appBaseUrl, "/api/twilio/voice", {
    lead_id: input.leadId,
    follow_up_id: input.followUpId,
    customer_name: input.customerName ?? "Lead",
  });

  const statusUrl = buildSignedUrl(input.appBaseUrl, "/api/twilio/status", {
    lead_id: input.leadId,
    follow_up_id: input.followUpId,
    customer_name: input.customerName ?? "Lead",
  });

  const requestBody = new URLSearchParams();
  requestBody.set("To", input.toNumber);
  requestBody.set("From", fromNumber);
  requestBody.set("Url", voiceUrl);
  requestBody.set("Method", "POST");
  requestBody.set("StatusCallback", statusUrl);
  requestBody.set("StatusCallbackMethod", "POST");
  requestBody.append("StatusCallbackEvent", "completed");

  const basicAuth = Buffer.from(`${accountSid}:${authToken}`).toString("base64");
  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Calls.json`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basicAuth}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: requestBody.toString(),
  });

  const text = await response.text();
  const json = text ? tryParseJson(text) : null;

  if (!response.ok) {
    throw new Error(`Twilio call creation failed (${response.status}): ${text}`);
  }

  const requestId =
    json && typeof json === "object" && "sid" in json && typeof json.sid === "string" && json.sid.trim() ? json.sid : null;

  return {
    requestId,
    raw: json ?? text,
  };
}
