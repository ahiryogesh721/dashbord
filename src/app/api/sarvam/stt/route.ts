import { NextRequest, NextResponse } from "next/server";

import { sarvamRouteErrorResponse, verifySarvamRouteSecret } from "@/lib/sarvam-route";
import { transcribeSarvamSpeech } from "@/lib/sarvam";

const STT_MODE_VALUES = ["transcribe", "translate", "verbatim", "translit", "codemix"] as const;
const STT_MODEL_VALUES = ["saarika:v2.5", "saaras:v3"] as const;

function readOptionalString(formData: FormData, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = formData.get(key);
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return undefined;
}

function parseOptionalBoolean(value: string | undefined): boolean | null | undefined {
  if (value === undefined) return undefined;

  const normalized = value.trim().toLowerCase();
  if (["true", "1", "yes", "y"].includes(normalized)) return true;
  if (["false", "0", "no", "n"].includes(normalized)) return false;
  return null;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!verifySarvamRouteSecret(request)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const formData = await request.formData();
    const file = formData.get("file") ?? formData.get("audio");
    if (!(file instanceof File)) {
      return NextResponse.json(
        {
          ok: false,
          error: "Missing audio file. Provide multipart field `file` or `audio`.",
        },
        { status: 400 },
      );
    }

    const withTimestampsRaw = readOptionalString(formData, ["with_timestamps", "withTimestamps"]);
    const withTimestamps = parseOptionalBoolean(withTimestampsRaw);
    if (withTimestamps === null) {
      return NextResponse.json(
        {
          ok: false,
          error: "`with_timestamps` must be boolean-like (true/false/1/0).",
        },
        { status: 400 },
      );
    }

    const modelRaw = readOptionalString(formData, ["model"]);
    if (modelRaw && !STT_MODEL_VALUES.includes(modelRaw as (typeof STT_MODEL_VALUES)[number])) {
      return NextResponse.json(
        {
          ok: false,
          error: `Invalid model. Allowed: ${STT_MODEL_VALUES.join(", ")}`,
        },
        { status: 400 },
      );
    }

    const modeRaw = readOptionalString(formData, ["mode"]);
    if (modeRaw && !STT_MODE_VALUES.includes(modeRaw as (typeof STT_MODE_VALUES)[number])) {
      return NextResponse.json(
        {
          ok: false,
          error: `Invalid mode. Allowed: ${STT_MODE_VALUES.join(", ")}`,
        },
        { status: 400 },
      );
    }

    const response = await transcribeSarvamSpeech({
      file,
      fileName: file.name || undefined,
      model: modelRaw as (typeof STT_MODEL_VALUES)[number] | undefined,
      mode: modeRaw as (typeof STT_MODE_VALUES)[number] | undefined,
      languageCode: readOptionalString(formData, ["language_code", "languageCode"]),
      inputAudioCodec: readOptionalString(formData, ["input_audio_codec", "inputAudioCodec"]),
      withTimestamps,
    });

    return NextResponse.json({
      ok: true,
      data: response,
    });
  } catch (error) {
    return sarvamRouteErrorResponse(error, { invalidBodyMessage: "Invalid STT request body" });
  }
}
