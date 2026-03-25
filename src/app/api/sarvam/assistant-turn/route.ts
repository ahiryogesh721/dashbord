import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import {
  createSarvamChatCompletion,
  extractSarvamAssistantText,
  synthesizeSarvamSpeech,
  transcribeSarvamSpeech,
} from "@/lib/sarvam";
import { sarvamRouteErrorResponse, verifySarvamRouteSecret } from "@/lib/sarvam-route";

const chatMessageSchema = z.object({
  role: z.enum(["system", "user", "assistant"]),
  content: z.string().trim().min(1).max(20_000),
});

const assistantTurnRequestSchema = z.object({
  transcript: z.string().trim().min(1).max(20_000).optional(),
  audioBase64: z.string().trim().min(1).optional(),
  audio_base64: z.string().trim().min(1).optional(),
  audioMimeType: z.string().trim().min(3).max(80).optional(),
  audio_mime_type: z.string().trim().min(3).max(80).optional(),
  audioFileName: z.string().trim().min(1).max(128).optional(),
  audio_file_name: z.string().trim().min(1).max(128).optional(),
  history: z.array(chatMessageSchema).max(40).optional(),
  systemPrompt: z.string().trim().min(1).max(8_000).optional(),
  system_prompt: z.string().trim().min(1).max(8_000).optional(),
  responseLanguageCode: z.string().trim().min(2).max(32).optional(),
  response_language_code: z.string().trim().min(2).max(32).optional(),
  sttModel: z.enum(["saarika:v2.5", "saaras:v3"]).optional(),
  stt_mode: z.enum(["transcribe", "translate", "verbatim", "translit", "codemix"]).optional(),
  sttMode: z.enum(["transcribe", "translate", "verbatim", "translit", "codemix"]).optional(),
  chatModel: z.string().trim().min(1).max(100).optional(),
  chatTemperature: z.number().min(0).max(2).optional(),
  ttsSpeaker: z.string().trim().min(1).max(120).optional(),
  ttsModel: z.enum(["bulbul:v2", "bulbul:v3"]).optional(),
  ttsSpeechSampleRate: z.number().int().positive().optional(),
  tts_speech_sample_rate: z.number().int().positive().optional(),
  ttsOutputAudioCodec: z.string().trim().min(1).max(64).optional(),
  tts_output_audio_codec: z.string().trim().min(1).max(64).optional(),
  withTimestamps: z.boolean().optional(),
  with_timestamps: z.boolean().optional(),
});

function decodeAudioBase64({
  value,
  mimeType,
  fileName,
}: {
  value: string;
  mimeType?: string;
  fileName?: string;
}): { blob: Blob; fileName: string; mimeType: string } {
  let payload = value.trim();
  let resolvedMimeType = mimeType?.trim() || "audio/wav";

  const dataUriMatch = /^data:([^;]+);base64,(.+)$/i.exec(payload);
  if (dataUriMatch) {
    resolvedMimeType = mimeType?.trim() || dataUriMatch[1];
    payload = dataUriMatch[2];
  }

  const bytes = Buffer.from(payload, "base64");
  if (!bytes.length) {
    throw new Error("audioBase64 is empty or invalid");
  }

  const extension = resolvedMimeType.split("/")[1]?.replace(/[^a-zA-Z0-9]/g, "") || "wav";
  const resolvedFileName = fileName?.trim() || `voice-input.${extension}`;

  return {
    blob: new Blob([bytes], { type: resolvedMimeType }),
    fileName: resolvedFileName,
    mimeType: resolvedMimeType,
  };
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!verifySarvamRouteSecret(request)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json();
    const parsed = assistantTurnRequestSchema.parse(body);

    let transcript = parsed.transcript?.trim() ?? "";
    let detectedLanguageCode: string | null = null;
    let sttRequestId: string | null = null;

    if (!transcript) {
      const audioBase64 = parsed.audioBase64 ?? parsed.audio_base64;
      if (!audioBase64) {
        return NextResponse.json(
          {
            ok: false,
            error: "Provide either `transcript` or `audioBase64`.",
          },
          { status: 400 },
        );
      }

      const decodedAudio = decodeAudioBase64({
        value: audioBase64,
        mimeType: parsed.audioMimeType ?? parsed.audio_mime_type,
        fileName: parsed.audioFileName ?? parsed.audio_file_name,
      });

      const sttResponse = await transcribeSarvamSpeech({
        file: decodedAudio.blob,
        fileName: decodedAudio.fileName,
        model: parsed.sttModel,
        mode: parsed.sttMode ?? parsed.stt_mode,
        withTimestamps: parsed.withTimestamps ?? parsed.with_timestamps,
      });

      transcript = sttResponse.transcript?.trim() ?? "";
      detectedLanguageCode = sttResponse.language_code ?? null;
      sttRequestId = sttResponse.request_id ?? null;
    }

    if (!transcript) {
      return NextResponse.json(
        {
          ok: false,
          error: "Sarvam STT did not return transcript text.",
        },
        { status: 422 },
      );
    }

    const messages = [
      ...(parsed.systemPrompt || parsed.system_prompt
        ? [{ role: "system" as const, content: (parsed.systemPrompt ?? parsed.system_prompt) as string }]
        : []),
      ...(parsed.history ?? []),
      { role: "user" as const, content: transcript },
    ];

    const chatResponse = await createSarvamChatCompletion({
      messages,
      model: parsed.chatModel,
      temperature: parsed.chatTemperature,
    });

    const assistantText = extractSarvamAssistantText(chatResponse);
    if (!assistantText) {
      throw new Error("Sarvam chat completion did not return assistant text.");
    }

    const ttsResponse = await synthesizeSarvamSpeech({
      text: assistantText,
      targetLanguageCode:
        parsed.responseLanguageCode ??
        parsed.response_language_code ??
        detectedLanguageCode ??
        process.env.SARVAM_TTS_TARGET_LANGUAGE_CODE,
      speaker: parsed.ttsSpeaker,
      model: parsed.ttsModel,
      speechSampleRate: parsed.ttsSpeechSampleRate ?? parsed.tts_speech_sample_rate,
      outputAudioCodec: parsed.ttsOutputAudioCodec ?? parsed.tts_output_audio_codec,
    });

    const audioBase64 = ttsResponse.audios?.[0] ?? null;
    if (!audioBase64) {
      throw new Error("Sarvam TTS did not return audio data.");
    }

    return NextResponse.json({
      ok: true,
      data: {
        transcript,
        assistantText,
        detectedLanguageCode,
        audioBase64,
        sttRequestId,
        chatId: chatResponse.id ?? null,
        ttsRequestId: ttsResponse.request_id ?? null,
        usage: chatResponse.usage ?? null,
      },
    });
  } catch (error) {
    return sarvamRouteErrorResponse(error);
  }
}
