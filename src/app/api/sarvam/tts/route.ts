import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { sarvamRouteErrorResponse, verifySarvamRouteSecret } from "@/lib/sarvam-route";
import { synthesizeSarvamSpeech } from "@/lib/sarvam";

const ttsRequestSchema = z.object({
  text: z.string().trim().min(1).max(8_000),
  targetLanguageCode: z.string().trim().min(2).max(32).optional(),
  target_language_code: z.string().trim().min(2).max(32).optional(),
  speaker: z.string().trim().min(1).max(120).optional(),
  pitch: z.number().min(-20).max(20).optional(),
  pace: z.number().min(0.1).max(3).optional(),
  loudness: z.number().min(-60).max(60).optional(),
  speechSampleRate: z.number().int().positive().optional(),
  speech_sample_rate: z.number().int().positive().optional(),
  enablePreprocessing: z.boolean().optional(),
  enable_preprocessing: z.boolean().optional(),
  model: z.enum(["bulbul:v2", "bulbul:v3"]).optional(),
  outputAudioCodec: z.string().trim().min(1).max(64).optional(),
  output_audio_codec: z.string().trim().min(1).max(64).optional(),
  temperature: z.number().min(0).max(2).optional(),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!verifySarvamRouteSecret(request)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json();
    const parsed = ttsRequestSchema.parse(body);

    const response = await synthesizeSarvamSpeech({
      text: parsed.text,
      targetLanguageCode: parsed.targetLanguageCode ?? parsed.target_language_code,
      speaker: parsed.speaker,
      pitch: parsed.pitch,
      pace: parsed.pace,
      loudness: parsed.loudness,
      speechSampleRate: parsed.speechSampleRate ?? parsed.speech_sample_rate,
      enablePreprocessing: parsed.enablePreprocessing ?? parsed.enable_preprocessing,
      model: parsed.model,
      outputAudioCodec: parsed.outputAudioCodec ?? parsed.output_audio_codec,
      temperature: parsed.temperature,
    });

    const audioBase64 = response.audios?.[0] ?? null;
    return NextResponse.json({
      ok: true,
      data: {
        requestId: response.request_id ?? null,
        audioBase64,
        audios: response.audios ?? [],
      },
    });
  } catch (error) {
    return sarvamRouteErrorResponse(error);
  }
}
