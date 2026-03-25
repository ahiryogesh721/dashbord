import { randomUUID, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

import { loadEnvConfig } from "@next/env";
import { WebSocket, WebSocketServer } from "ws";

import {
  concatUint8Arrays,
  createWavFromMuLaw,
  decodeMuLawToPcm16,
  rmsLevel,
  wavBase64ToMuLawBase64,
} from "../lib/audio-codec";

loadEnvConfig(process.cwd());

type TwilioIncomingMessage =
  | {
      event: "connected";
    }
  | {
      event: "start";
      streamSid?: string;
      start?: {
        callSid?: string;
        customParameters?: Record<string, string>;
      };
    }
  | {
      event: "media";
      streamSid?: string;
      media?: {
        payload?: string;
        track?: string;
      };
    }
  | {
      event: "mark";
      streamSid?: string;
      mark?: {
        name?: string;
      };
    }
  | {
      event: "stop";
      streamSid?: string;
    };

type ConversationHistoryItem = {
  role: "assistant" | "user";
  content: string;
};

type CallAnalysis = {
  summary: string;
  extractedVariables: {
    customer_name: string | null;
    property_use: string | null;
    layout_preference: string | null;
    visit_time: string | null;
  };
};

type CallSession = {
  socket: WebSocket;
  streamSid: string | null;
  callSid: string | null;
  customParameters: Record<string, string>;
  callStartedAt: number;
  history: ConversationHistoryItem[];
  transcriptEntries: string[];
  currentTurnChunks: Uint8Array[];
  speechStartedAt: number | null;
  lastVoiceAt: number | null;
  hasDetectedSpeech: boolean;
  isProcessingTurn: boolean;
  isPlayingAudio: boolean;
  greeted: boolean;
  stopRequested: boolean;
  finalized: boolean;
  pendingMarks: Set<string>;
};

const DEFAULT_BRIDGE_HOST = process.env.TWILIO_MEDIA_BRIDGE_HOST?.trim() || "0.0.0.0";
const DEFAULT_BRIDGE_PORT = parsePositiveInteger(process.env.PORT ?? process.env.TWILIO_MEDIA_BRIDGE_PORT, 8080);
const DEFAULT_BRIDGE_PATH = process.env.TWILIO_MEDIA_BRIDGE_PATH?.trim() || "/twilio/media";
const AUDIO_SAMPLE_RATE = 8000;
const MAX_TURN_MS = parsePositiveInteger(process.env.TWILIO_MAX_TURN_MS, 6000);
const MIN_SPEECH_MS = parsePositiveInteger(process.env.TWILIO_MIN_SPEECH_MS, 500);
const SILENCE_MS = parsePositiveInteger(process.env.TWILIO_SILENCE_MS, 900);
const VAD_RMS_THRESHOLD = parsePositiveInteger(process.env.TWILIO_VAD_RMS_THRESHOLD, 900);
const INITIAL_GREETING_TEMPLATE =
  process.env.TWILIO_INITIAL_GREETING?.trim() ||
  "Hello {{customer_name}}, this is the real estate assistant. How can I help you today?";

function parsePositiveInteger(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw?.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.floor(parsed);
}

function parseJson<T>(value: string): T | null {
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

function secretMatches(expected: string, incoming: string | null): boolean {
  if (!incoming) return false;

  const expectedBuffer = Buffer.from(expected);
  const incomingBuffer = Buffer.from(incoming);
  if (expectedBuffer.length !== incomingBuffer.length) return false;

  return timingSafeEqual(expectedBuffer, incomingBuffer);
}

function verifyBridgeUpgradeToken(url: URL): boolean {
  const expected = process.env.TWILIO_MEDIA_BRIDGE_SECRET?.trim();
  if (expected === undefined) return true;
  if (!expected) return false;

  return secretMatches(expected, url.searchParams.get("token"));
}

function websocketIsOpen(socket: WebSocket): boolean {
  return socket.readyState === WebSocket.OPEN;
}

function createSession(socket: WebSocket): CallSession {
  return {
    socket,
    streamSid: null,
    callSid: null,
    customParameters: {},
    callStartedAt: Date.now(),
    history: [],
    transcriptEntries: [],
    currentTurnChunks: [],
    speechStartedAt: null,
    lastVoiceAt: null,
    hasDetectedSpeech: false,
    isProcessingTurn: false,
    isPlayingAudio: false,
    greeted: false,
    stopRequested: false,
    finalized: false,
    pendingMarks: new Set<string>(),
  };
}

function resetTurnState(session: CallSession): void {
  session.currentTurnChunks = [];
  session.speechStartedAt = null;
  session.lastVoiceAt = null;
  session.hasDetectedSpeech = false;
}

function getAssistantBaseOrigin(session: CallSession): string {
  const assistantTurnUrl = session.customParameters.assistant_turn_url?.trim();
  if (!assistantTurnUrl) {
    throw new Error("Twilio stream is missing assistant_turn_url custom parameter");
  }

  return new URL(assistantTurnUrl).origin;
}

function getAssistantTurnUrl(session: CallSession): string {
  const assistantTurnUrl = session.customParameters.assistant_turn_url?.trim();
  if (!assistantTurnUrl) {
    throw new Error("Twilio stream is missing assistant_turn_url custom parameter");
  }

  return assistantTurnUrl;
}

function getCallEndedUrl(session: CallSession): string {
  const callEndedUrl = session.customParameters.call_ended_url?.trim();
  if (!callEndedUrl) {
    throw new Error("Twilio stream is missing call_ended_url custom parameter");
  }

  return callEndedUrl;
}

function createSarvamHeaders(): HeadersInit {
  const headers: HeadersInit = {
    "content-type": "application/json",
  };

  const routeSecret = process.env.SARVAM_ROUTE_SECRET?.trim();
  if (routeSecret) {
    headers.authorization = `Bearer ${routeSecret}`;
  }

  return headers;
}

function createCallEndedHeaders(): HeadersInit {
  const headers: HeadersInit = {
    "content-type": "application/json",
  };

  const webhookSecret = process.env.N8N_WEBHOOK_SECRET?.trim();
  if (webhookSecret) {
    headers["x-webhook-secret"] = webhookSecret;
  }

  return headers;
}

async function postJson<T>(url: string, body: unknown, headers: HeadersInit): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    cache: "no-store",
  });

  const text = await response.text();
  const json = text ? parseJson<T>(text) : null;

  if (!response.ok || json === null) {
    throw new Error(`Request to ${url} failed (${response.status}): ${text}`);
  }

  return json;
}

async function synthesizeGreeting(session: CallSession, greetingText: string): Promise<string | null> {
  const ttsUrl = new URL("/api/sarvam/tts", getAssistantBaseOrigin(session)).toString();
  const response = await postJson<{
    ok: boolean;
    data?: {
      audioBase64?: string | null;
    };
    error?: string;
  }>(
    ttsUrl,
    {
      text: greetingText,
      speechSampleRate: AUDIO_SAMPLE_RATE,
      outputAudioCodec: "wav",
      speaker: process.env.TWILIO_TTS_SPEAKER?.trim() || undefined,
      model: process.env.TWILIO_TTS_MODEL?.trim() || undefined,
      targetLanguageCode: process.env.TWILIO_RESPONSE_LANGUAGE_CODE?.trim() || undefined,
    },
    createSarvamHeaders(),
  );

  if (!response.ok || !response.data?.audioBase64) {
    return null;
  }

  return response.data.audioBase64;
}

async function requestAssistantTurn(session: CallSession, audioBase64: string): Promise<{
  transcript: string;
  assistantText: string;
  audioBase64: string;
}> {
  const response = await postJson<{
    ok: boolean;
    data?: {
      transcript?: string;
      assistantText?: string;
      audioBase64?: string;
    };
    error?: string;
  }>(
    getAssistantTurnUrl(session),
    {
      audioBase64,
      audioMimeType: "audio/wav",
      history: session.history,
      systemPrompt: process.env.TWILIO_SYSTEM_PROMPT?.trim() || undefined,
      responseLanguageCode: process.env.TWILIO_RESPONSE_LANGUAGE_CODE?.trim() || undefined,
      sttModel: process.env.TWILIO_STT_MODEL?.trim() || undefined,
      sttMode: process.env.TWILIO_STT_MODE?.trim() || undefined,
      ttsSpeaker: process.env.TWILIO_TTS_SPEAKER?.trim() || undefined,
      ttsModel: process.env.TWILIO_TTS_MODEL?.trim() || undefined,
      ttsOutputAudioCodec: "wav",
      ttsSpeechSampleRate: AUDIO_SAMPLE_RATE,
    },
    createSarvamHeaders(),
  );

  if (!response.ok || !response.data?.transcript || !response.data.assistantText || !response.data.audioBase64) {
    throw new Error(response.error || "Sarvam assistant turn did not return transcript, assistant text, and audio");
  }

  return {
    transcript: response.data.transcript,
    assistantText: response.data.assistantText,
    audioBase64: response.data.audioBase64,
  };
}

async function analyzeConversation(session: CallSession, transcript: string): Promise<CallAnalysis> {
  const chatUrl = new URL("/api/sarvam/chat", getAssistantBaseOrigin(session)).toString();
  const response = await postJson<{
    ok: boolean;
    data?: {
      assistantText?: string | null;
    };
    error?: string;
  }>(
    chatUrl,
    {
      temperature: 0,
      messages: [
        {
          role: "system",
          content:
            'Return ONLY valid JSON with shape {"summary":string,"extracted_variables":{"customer_name":string|null,"property_use":string|null,"layout_preference":string|null,"visit_time":string|null}}. Use null for unknown fields.',
        },
        {
          role: "user",
          content: transcript,
        },
      ],
    },
    createSarvamHeaders(),
  );

  const parsed = parseJson<{
    summary?: string;
    extracted_variables?: {
      customer_name?: string | null;
      property_use?: string | null;
      layout_preference?: string | null;
      visit_time?: string | null;
    };
  }>(response.data?.assistantText ?? "");

  return {
    summary: parsed?.summary?.trim() || transcript.slice(0, 800),
    extractedVariables: {
      customer_name: parsed?.extracted_variables?.customer_name?.trim() || null,
      property_use: parsed?.extracted_variables?.property_use?.trim() || null,
      layout_preference: parsed?.extracted_variables?.layout_preference?.trim() || null,
      visit_time: parsed?.extracted_variables?.visit_time?.trim() || null,
    },
  };
}

function getCurrentTurnDurationMs(session: CallSession): number {
  const totalBytes = session.currentTurnChunks.reduce((sum, chunk) => sum + chunk.length, 0);
  return Math.round((totalBytes / AUDIO_SAMPLE_RATE) * 1000);
}

function renderTemplate(template: string, replacements: Record<string, string | null | undefined>): string {
  let output = template;
  for (const [key, value] of Object.entries(replacements)) {
    output = output.replaceAll(`{{${key}}}`, value?.trim() || "");
  }
  return output.replace(/\s+/g, " ").trim();
}

function sendTwilioMessage(session: CallSession, payload: unknown): void {
  if (!session.streamSid || !websocketIsOpen(session.socket)) return;
  session.socket.send(JSON.stringify(payload));
}

function sendClear(session: CallSession): void {
  if (!session.streamSid) return;
  sendTwilioMessage(session, {
    event: "clear",
    streamSid: session.streamSid,
  });
  session.pendingMarks.clear();
  session.isPlayingAudio = false;
}

function playAudioToTwilio(session: CallSession, wavBase64: string): void {
  if (!session.streamSid) return;

  const payload = wavBase64ToMuLawBase64(wavBase64, AUDIO_SAMPLE_RATE);
  const markName = `assistant-${randomUUID()}`;

  sendTwilioMessage(session, {
    event: "media",
    streamSid: session.streamSid,
    media: {
      payload,
    },
  });

  sendTwilioMessage(session, {
    event: "mark",
    streamSid: session.streamSid,
    mark: {
      name: markName,
    },
  });

  session.pendingMarks.add(markName);
  session.isPlayingAudio = true;
}

async function maybeSendInitialGreeting(session: CallSession): Promise<void> {
  if (session.greeted || !session.streamSid) return;

  session.greeted = true;
  const greeting = renderTemplate(INITIAL_GREETING_TEMPLATE, {
    customer_name: session.customParameters.customer_name,
  });

  if (!greeting) return;

  try {
    const audioBase64 = await synthesizeGreeting(session, greeting);
    if (!audioBase64) return;

    session.history.push({
      role: "assistant",
      content: greeting,
    });
    session.transcriptEntries.push(`Assistant: ${greeting}`);
    playAudioToTwilio(session, audioBase64);
  } catch (error) {
    console.error("Unable to synthesize initial greeting", error);
  }
}

async function finalizeSession(session: CallSession): Promise<void> {
  if (session.finalized) return;
  session.finalized = true;

  const hasUserSpeech = session.history.some((entry) => entry.role === "user");
  if (!hasUserSpeech) {
    return;
  }

  const transcript = session.transcriptEntries.join("\n").trim();
  if (!transcript) return;

  try {
    const analysis = await analyzeConversation(session, transcript);
    await postJson(
      getCallEndedUrl(session),
      {
        call_date: new Date().toISOString(),
        to_number: session.customParameters.to_number ?? "",
        call_duration: Math.max(1, Math.round((Date.now() - session.callStartedAt) / 1000)),
        call_status: "completed",
        answered: true,
        call_report: {
          transcript,
          summary: analysis.summary,
          recording_url: null,
          extracted_variables: analysis.extractedVariables,
        },
        raw_payload: {
          provider: "twilio_media_bridge",
          call_sid: session.callSid,
          custom_parameters: session.customParameters,
          history: session.history,
        },
      },
      createCallEndedHeaders(),
    );
  } catch (error) {
    console.error("Unable to post call-ended payload from Twilio media bridge", error);
  }
}

async function processCurrentTurn(session: CallSession): Promise<void> {
  if (session.isProcessingTurn || !session.hasDetectedSpeech) return;

  const utteranceBytes = concatUint8Arrays(session.currentTurnChunks);
  if (utteranceBytes.length === 0) {
    resetTurnState(session);
    return;
  }

  session.isProcessingTurn = true;
  resetTurnState(session);

  try {
    const wavBytes = createWavFromMuLaw(utteranceBytes, AUDIO_SAMPLE_RATE);
    const wavBase64 = Buffer.from(wavBytes).toString("base64");
    const response = await requestAssistantTurn(session, wavBase64);

    const transcript = response.transcript.trim();
    const assistantText = response.assistantText.trim();

    if (transcript) {
      session.history.push({
        role: "user",
        content: transcript,
      });
      session.transcriptEntries.push(`User: ${transcript}`);
    }

    if (assistantText) {
      session.history.push({
        role: "assistant",
        content: assistantText,
      });
      session.transcriptEntries.push(`Assistant: ${assistantText}`);
    }

    if (response.audioBase64 && !session.stopRequested) {
      playAudioToTwilio(session, response.audioBase64);
    }
  } catch (error) {
    console.error("Twilio media bridge failed to process current turn", error);
  } finally {
    session.isProcessingTurn = false;

    if (session.stopRequested) {
      await finalizeSession(session);
    }
  }
}

function maybeQueueTurnProcessing(session: CallSession): void {
  if (session.isProcessingTurn || session.isPlayingAudio || !session.hasDetectedSpeech) return;

  const now = Date.now();
  const currentDuration = getCurrentTurnDurationMs(session);
  const silenceDuration = session.lastVoiceAt ? now - session.lastVoiceAt : 0;

  if (currentDuration >= MAX_TURN_MS) {
    void processCurrentTurn(session);
    return;
  }

  if (currentDuration >= MIN_SPEECH_MS && silenceDuration >= SILENCE_MS) {
    void processCurrentTurn(session);
  }
}

async function handleMediaEvent(session: CallSession, message: Extract<TwilioIncomingMessage, { event: "media" }>): Promise<void> {
  if (message.media?.track && message.media.track !== "inbound") return;
  if (!message.media?.payload) return;

  const muLawBytes = new Uint8Array(Buffer.from(message.media.payload, "base64"));
  if (muLawBytes.length === 0) return;

  const pcmSamples = decodeMuLawToPcm16(muLawBytes);
  const level = rmsLevel(pcmSamples);
  const isVoice = level >= VAD_RMS_THRESHOLD;
  const now = Date.now();

  if (session.isPlayingAudio && isVoice) {
    sendClear(session);
  }

  if (session.isProcessingTurn) {
    return;
  }

  if (isVoice) {
    if (!session.speechStartedAt) {
      session.speechStartedAt = now;
    }
    session.lastVoiceAt = now;
    session.hasDetectedSpeech = true;
  }

  if (session.hasDetectedSpeech) {
    session.currentTurnChunks.push(muLawBytes);
  }

  maybeQueueTurnProcessing(session);
}

async function handleTwilioMessage(session: CallSession, rawMessage: WebSocket.RawData): Promise<void> {
  const parsed = parseJson<TwilioIncomingMessage>(rawMessage.toString());
  if (!parsed) return;

  if ("streamSid" in parsed && parsed.streamSid) {
    session.streamSid = parsed.streamSid;
  }

  switch (parsed.event) {
    case "connected":
      return;
    case "start":
      session.streamSid = parsed.streamSid ?? session.streamSid;
      session.callSid = parsed.start?.callSid ?? session.callSid;
      session.customParameters = parsed.start?.customParameters ?? {};
      await maybeSendInitialGreeting(session);
      return;
    case "media":
      await handleMediaEvent(session, parsed);
      return;
    case "mark":
      if (parsed.mark?.name && session.pendingMarks.has(parsed.mark.name)) {
        session.pendingMarks.delete(parsed.mark.name);
      }
      if (session.pendingMarks.size === 0) {
        session.isPlayingAudio = false;
      }
      maybeQueueTurnProcessing(session);
      return;
    case "stop":
      session.stopRequested = true;
      if (!session.isProcessingTurn) {
        await finalizeSession(session);
      }
      return;
    default:
      return;
  }
}

const httpServer = createServer((request, response) => {
  const requestUrl = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);

  if (requestUrl.pathname === "/healthz") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true }));
    return;
  }

  response.writeHead(404, { "content-type": "application/json" });
  response.end(JSON.stringify({ ok: false, error: "Not found" }));
});

const websocketServer = new WebSocketServer({ noServer: true });

httpServer.on("upgrade", (request, socket, head) => {
  const requestUrl = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  if (requestUrl.pathname !== DEFAULT_BRIDGE_PATH || !verifyBridgeUpgradeToken(requestUrl)) {
    socket.destroy();
    return;
  }

  websocketServer.handleUpgrade(request, socket, head, (websocket) => {
    websocketServer.emit("connection", websocket, request);
  });
});

websocketServer.on("connection", (socket) => {
  const session = createSession(socket);

  socket.on("message", (message) => {
    void handleTwilioMessage(session, message);
  });

  socket.on("close", () => {
    if (!session.finalized) {
      void finalizeSession(session);
    }
  });

  socket.on("error", (error) => {
    console.error("Twilio media bridge websocket error", error);
  });
});

httpServer.listen(DEFAULT_BRIDGE_PORT, DEFAULT_BRIDGE_HOST, () => {
  console.info(
    `Twilio media bridge listening on http://${DEFAULT_BRIDGE_HOST}:${DEFAULT_BRIDGE_PORT}${DEFAULT_BRIDGE_PATH} (health: /healthz)`,
  );
});
