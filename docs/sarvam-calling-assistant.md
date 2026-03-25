# Sarvam Calling Assistant Integration

## What This Repo Now Provides

- `src/lib/sarvam.ts`: typed Sarvam API client wrappers
- `POST /api/sarvam/stt`: speech-to-text proxy
- `POST /api/sarvam/chat`: chat completion proxy
- `POST /api/sarvam/tts`: text-to-speech proxy
- `POST /api/sarvam/assistant-turn`: orchestration (STT -> chat -> TTS)

## Environment Variables

- Required: `SARVAM_API_KEY`
- Optional:
  - `SARVAM_ROUTE_SECRET`
  - `SARVAM_BASE_URL`
  - `SARVAM_HTTP_TIMEOUT_MS`
  - `SARVAM_STT_MODEL`
  - `SARVAM_STT_MODE`
  - `SARVAM_CHAT_MODEL`
  - `SARVAM_TTS_MODEL`
  - `SARVAM_TTS_TARGET_LANGUAGE_CODE`

If `SARVAM_ROUTE_SECRET` is set, call these endpoints with:
- `Authorization: Bearer <SARVAM_ROUTE_SECRET>` or
- `x-sarvam-secret: <SARVAM_ROUTE_SECRET>`

## Assistant Turn API

`POST /api/sarvam/assistant-turn`

### JSON Input

- Use `transcript` when STT is done outside this backend.
- Use `audioBase64` when this backend should run STT.

Example:

```json
{
  "audioBase64": "<base64 audio>",
  "audioMimeType": "audio/wav",
  "history": [
    { "role": "assistant", "content": "Hello, how can I help?" }
  ],
  "systemPrompt": "You are a real-estate calling assistant.",
  "responseLanguageCode": "en-IN"
}
```

### JSON Output

```json
{
  "ok": true,
  "data": {
    "transcript": "I want a 2BHK in Noida",
    "assistantText": "Sure. What is your preferred move-in timeline?",
    "detectedLanguageCode": "en-IN",
    "audioBase64": "<base64 output audio>",
    "sttRequestId": "stt-...",
    "chatId": "chatcmpl-...",
    "ttsRequestId": "tts-..."
  }
}
```

## Telephony Layer (Needed for Real Calling)

Sarvam handles STT/chat/TTS but not call transport. Keep using a telephony/media layer:

- Twilio Media Streams
- Exotel
- Plivo
- LiveKit

This repo now includes Twilio-facing webhook routes:

- `GET|POST /api/twilio/voice`: returns TwiML that connects the call to `TWILIO_MEDIA_STREAM_URL`
- `POST /api/twilio/status`: generates a minimal fallback call-ended event for failed / unanswered calls
- `src/server/twilio-media-bridge.ts`: the included bridge service that accepts Twilio Media Streams and calls your Sarvam routes

Run the bridge with:

```bash
npm run twilio:bridge
```

You still need an always-on media bridge service behind `TWILIO_MEDIA_STREAM_URL` to:

- receive Twilio audio over WebSocket
- call `/api/sarvam/assistant-turn` (or Sarvam streaming APIs directly)
- post the final call-ended payload to `/api/webhooks/call-ended`

Recommended runtime call loop:

1. Receive caller audio chunk.
2. Send chunk/turn to `/api/sarvam/assistant-turn`.
3. Play returned `audioBase64` back to caller.
4. Repeat with interruption and turn detection logic.
