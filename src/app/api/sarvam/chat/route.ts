import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { createSarvamChatCompletion, extractSarvamAssistantText } from "@/lib/sarvam";
import { sarvamRouteErrorResponse, verifySarvamRouteSecret } from "@/lib/sarvam-route";

const chatMessageSchema = z.object({
  role: z.enum(["system", "user", "assistant"]),
  content: z.string().trim().min(1).max(20_000),
});

const chatRequestSchema = z.object({
  messages: z.array(chatMessageSchema).min(1).max(40),
  model: z.string().trim().min(1).max(100).optional(),
  temperature: z.number().min(0).max(2).optional(),
  topP: z.number().min(0).max(1).optional(),
  maxTokens: z.number().int().positive().max(8_192).optional(),
  reasoningEffort: z.enum(["low", "medium", "high"]).optional(),
  frequencyPenalty: z.number().min(-2).max(2).optional(),
  presencePenalty: z.number().min(-2).max(2).optional(),
  wikiGrounding: z.boolean().optional(),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (!verifySarvamRouteSecret(request)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json();
    const parsed = chatRequestSchema.parse(body);

    const completion = await createSarvamChatCompletion(parsed);
    const assistantText = extractSarvamAssistantText(completion);

    return NextResponse.json({
      ok: true,
      data: {
        completion,
        assistantText,
      },
    });
  } catch (error) {
    return sarvamRouteErrorResponse(error);
  }
}
