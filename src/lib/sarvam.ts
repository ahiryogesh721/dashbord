const DEFAULT_SARVAM_BASE_URL = "https://api.sarvam.ai";
const DEFAULT_SARVAM_CHAT_MODEL = "sarvam-m";
const DEFAULT_SARVAM_STT_MODEL = "saarika:v2.5";
const DEFAULT_SARVAM_TTS_MODEL = "bulbul:v3";
const DEFAULT_SARVAM_TTS_TARGET_LANGUAGE = "en-IN";
const DEFAULT_SARVAM_REQUEST_TIMEOUT_MS = 30_000;

export type SarvamChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type SarvamChatChoice = {
  finish_reason?: string | null;
  index?: number;
  message?: {
    role?: string;
    content?: unknown;
  } | null;
};

export type SarvamChatCompletionResponse = {
  id?: string;
  created?: number;
  model?: string;
  object?: string;
  choices?: SarvamChatChoice[];
  usage?: {
    completion_tokens?: number;
    prompt_tokens?: number;
    total_tokens?: number;
  } | null;
};

export type SarvamSpeechToTextInput = {
  file: Blob;
  fileName?: string;
  model?: "saarika:v2.5" | "saaras:v3";
  mode?: "transcribe" | "translate" | "verbatim" | "translit" | "codemix";
  languageCode?: string;
  inputAudioCodec?: string;
  withTimestamps?: boolean;
};

export type SarvamSpeechToTextResponse = {
  request_id?: string | null;
  transcript?: string;
  language_code?: string | null;
  language_probability?: number | null;
  timestamps?: {
    words?: string[];
    start_time_seconds?: number[];
    end_time_seconds?: number[];
  } | null;
  diarized_transcript?: {
    entries?: Array<{
      transcript?: string;
      start_time_seconds?: number;
      end_time_seconds?: number;
      speaker_id?: string;
    }>;
  } | null;
};

export type SarvamTextToSpeechInput = {
  text: string;
  targetLanguageCode?: string;
  speaker?: string;
  pitch?: number;
  pace?: number;
  loudness?: number;
  speechSampleRate?: number;
  enablePreprocessing?: boolean;
  model?: "bulbul:v2" | "bulbul:v3";
  outputAudioCodec?: string;
  temperature?: number;
};

export type SarvamTextToSpeechResponse = {
  request_id?: string | null;
  audios?: string[];
};

export type SarvamChatCompletionInput = {
  messages: SarvamChatMessage[];
  model?: string;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  reasoningEffort?: "low" | "medium" | "high";
  frequencyPenalty?: number;
  presencePenalty?: number;
  wikiGrounding?: boolean;
};

export class SarvamApiError extends Error {
  readonly endpoint: string;
  readonly status: number;
  readonly responseBody: string;

  constructor({
    endpoint,
    status,
    responseBody,
  }: {
    endpoint: string;
    status: number;
    responseBody: string;
  }) {
    super(`Sarvam API error (${status}) on ${endpoint}: ${responseBody || "No response body"}`);
    this.name = "SarvamApiError";
    this.endpoint = endpoint;
    this.status = status;
    this.responseBody = responseBody;
  }
}

function getRequiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value;
}

function resolveSarvamBaseUrl(): string {
  const customBaseUrl = process.env.SARVAM_BASE_URL?.trim();
  return (customBaseUrl || DEFAULT_SARVAM_BASE_URL).replace(/\/$/, "");
}

function resolveSarvamTimeoutMs(): number {
  const raw = process.env.SARVAM_HTTP_TIMEOUT_MS?.trim();
  if (!raw) return DEFAULT_SARVAM_REQUEST_TIMEOUT_MS;

  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_SARVAM_REQUEST_TIMEOUT_MS;
  }

  return Math.floor(parsed);
}

async function parseJsonResponse<T>(response: Response, endpoint: string): Promise<T> {
  const text = await response.text();
  if (!response.ok) {
    throw new SarvamApiError({
      endpoint,
      status: response.status,
      responseBody: text,
    });
  }

  if (!text.trim()) {
    return {} as T;
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Invalid JSON response from Sarvam endpoint ${endpoint}`);
  }
}

async function fetchSarvamJson<T>({
  endpoint,
  method = "POST",
  body,
  contentType,
}: {
  endpoint: string;
  method?: "POST";
  body: BodyInit;
  contentType?: "application/json";
}): Promise<T> {
  const apiKey = getRequiredEnv("SARVAM_API_KEY");
  const url = `${resolveSarvamBaseUrl()}${endpoint}`;
  const controller = new AbortController();
  const timeoutMs = resolveSarvamTimeoutMs();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  const headers = new Headers({
    "api-subscription-key": apiKey,
  });

  if (contentType) {
    headers.set("content-type", contentType);
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body,
      cache: "no-store",
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`Sarvam API request timed out after ${timeoutMs}ms (${endpoint})`);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }

  return parseJsonResponse<T>(response, endpoint);
}

function toPositiveNumber(value: number | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isFinite(value)) return undefined;
  return value;
}

export async function transcribeSarvamSpeech(input: SarvamSpeechToTextInput): Promise<SarvamSpeechToTextResponse> {
  const formData = new FormData();
  const fileName = input.fileName ?? (input.file instanceof File ? input.file.name : "audio.wav");

  formData.append("file", input.file, fileName);

  const resolvedModel = input.model ?? (process.env.SARVAM_STT_MODEL?.trim() as SarvamSpeechToTextInput["model"] | undefined) ?? DEFAULT_SARVAM_STT_MODEL;
  if (resolvedModel) {
    formData.append("model", resolvedModel);
  }

  const resolvedMode = input.mode ?? (process.env.SARVAM_STT_MODE?.trim() as SarvamSpeechToTextInput["mode"] | undefined);
  if (resolvedMode) {
    formData.append("mode", resolvedMode);
  }

  if (input.languageCode?.trim()) {
    formData.append("language_code", input.languageCode.trim());
  }

  if (input.inputAudioCodec?.trim()) {
    formData.append("input_audio_codec", input.inputAudioCodec.trim());
  }

  if (input.withTimestamps !== undefined) {
    formData.append("with_timestamps", String(input.withTimestamps));
  }

  return fetchSarvamJson<SarvamSpeechToTextResponse>({
    endpoint: "/speech-to-text",
    body: formData,
  });
}

export async function createSarvamChatCompletion(input: SarvamChatCompletionInput): Promise<SarvamChatCompletionResponse> {
  const resolvedModel = input.model?.trim() || process.env.SARVAM_CHAT_MODEL?.trim() || DEFAULT_SARVAM_CHAT_MODEL;

  const payload: Record<string, unknown> = {
    model: resolvedModel,
    messages: input.messages.map((message) => ({
      role: message.role,
      content: message.content,
    })),
  };

  if (input.temperature !== undefined) payload.temperature = toPositiveNumber(input.temperature);
  if (input.topP !== undefined) payload.top_p = toPositiveNumber(input.topP);
  if (input.maxTokens !== undefined) payload.max_tokens = Math.floor(input.maxTokens);
  if (input.reasoningEffort !== undefined) payload.reasoning_effort = input.reasoningEffort;
  if (input.frequencyPenalty !== undefined) payload.frequency_penalty = input.frequencyPenalty;
  if (input.presencePenalty !== undefined) payload.presence_penalty = input.presencePenalty;
  if (input.wikiGrounding !== undefined) payload.wiki_grounding = input.wikiGrounding;

  return fetchSarvamJson<SarvamChatCompletionResponse>({
    endpoint: "/v1/chat/completions",
    body: JSON.stringify(payload),
    contentType: "application/json",
  });
}

export async function synthesizeSarvamSpeech(input: SarvamTextToSpeechInput): Promise<SarvamTextToSpeechResponse> {
  const targetLanguageCode =
    input.targetLanguageCode?.trim() ||
    process.env.SARVAM_TTS_TARGET_LANGUAGE_CODE?.trim() ||
    DEFAULT_SARVAM_TTS_TARGET_LANGUAGE;

  const payload: Record<string, unknown> = {
    text: input.text,
    target_language_code: targetLanguageCode,
    model: input.model ?? (process.env.SARVAM_TTS_MODEL?.trim() as SarvamTextToSpeechInput["model"] | undefined) ?? DEFAULT_SARVAM_TTS_MODEL,
  };

  if (input.speaker?.trim()) payload.speaker = input.speaker.trim();
  if (input.pitch !== undefined) payload.pitch = input.pitch;
  if (input.pace !== undefined) payload.pace = input.pace;
  if (input.loudness !== undefined) payload.loudness = input.loudness;
  if (input.speechSampleRate !== undefined) payload.speech_sample_rate = input.speechSampleRate;
  if (input.enablePreprocessing !== undefined) payload.enable_preprocessing = input.enablePreprocessing;
  if (input.outputAudioCodec?.trim()) payload.output_audio_codec = input.outputAudioCodec.trim();
  if (input.temperature !== undefined) payload.temperature = input.temperature;

  return fetchSarvamJson<SarvamTextToSpeechResponse>({
    endpoint: "/text-to-speech",
    body: JSON.stringify(payload),
    contentType: "application/json",
  });
}

export function extractSarvamAssistantText(response: SarvamChatCompletionResponse): string | null {
  const choices = response.choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;

  for (const choice of choices) {
    const content = choice.message?.content;
    if (typeof content === "string" && content.trim()) {
      return content.trim();
    }
  }

  return null;
}

export function statusCodeFromSarvamError(status: number): number {
  if ([400, 401, 403, 404, 422, 429].includes(status)) return status;
  return 502;
}
