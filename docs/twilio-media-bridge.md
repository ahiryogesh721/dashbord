# Twilio Media Bridge

This repo now includes a Twilio media bridge service at:

- `src/server/twilio-media-bridge.ts`

Start it with:

```bash
npm run twilio:bridge
```

## What it does

The bridge:

1. accepts Twilio Media Streams over WebSocket
2. buffers caller speech into short turns
3. calls `/api/sarvam/assistant-turn`
4. converts the assistant audio back to `mulaw/8000`
5. streams the reply back into the live Twilio call
6. posts the final call-ended payload to `/api/webhooks/call-ended`

## Required env vars

In addition to the app env vars, set:

- `PORT` on hosts that inject it automatically (Render/Railway/Fly/etc.) or `TWILIO_MEDIA_BRIDGE_PORT` locally
- `TWILIO_MEDIA_BRIDGE_PORT` (default: `8080`)
- `TWILIO_MEDIA_BRIDGE_PATH` (default: `/twilio/media`)
- `TWILIO_MEDIA_BRIDGE_SECRET` if you want to protect the bridge WebSocket URL

Recommended tuning vars:

- `TWILIO_INITIAL_GREETING`
- `TWILIO_SYSTEM_PROMPT`
- `TWILIO_RESPONSE_LANGUAGE_CODE`
- `TWILIO_STT_MODEL`
- `TWILIO_STT_MODE`
- `TWILIO_TTS_MODEL`
- `TWILIO_TTS_SPEAKER`
- `TWILIO_MAX_TURN_MS`
- `TWILIO_MIN_SPEECH_MS`
- `TWILIO_SILENCE_MS`
- `TWILIO_VAD_RMS_THRESHOLD`

## What to put in `TWILIO_MEDIA_STREAM_URL`

Use the public `wss://` URL of the deployed bridge service.

Example:

```env
TWILIO_MEDIA_BRIDGE_PATH=/twilio/media
TWILIO_MEDIA_BRIDGE_SECRET=super-secret-bridge-token
TWILIO_MEDIA_STREAM_URL=wss://voice-bridge.yourdomain.com/twilio/media?token=super-secret-bridge-token
```

If you are testing locally, expose the bridge with a public tunnel and use the tunnel's `wss://` endpoint.

## Deployment shape

The Next.js app and the Twilio media bridge do not have to run in the same process.

Recommended setup:

- deploy the Next.js app normally
- deploy the bridge as a separate always-on Node service
- point `TWILIO_MEDIA_STREAM_URL` at the bridge service
- keep the rest of the app pointed at the Next.js deployment

## Health check

The bridge exposes:

- `GET /healthz`

Example local URL:

- `http://localhost:8080/healthz`
