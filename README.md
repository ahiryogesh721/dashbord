# Real Estate Voice AI Backend

Next.js + Supabase backend for lead lifecycle, scoring, visits, follow-ups, and dashboard metrics.

## Core Features

- Call-ended webhook ingestion with schema validation
- Lead scoring (`0-100`) and interest tagging (`hot` / `warm` / `cold`)
- Site visit tracking and follow-up scheduling
- Manual lead creation endpoint
- n8n-triggered call dispatch endpoint for Sarvam call provider
- Sarvam AI integration for STT, chat completions, and TTS
- Twilio outbound-call fallback for using your own Twilio number
- Founder dashboard APIs + UI

## API Routes

- `POST /api/webhooks/call-ended`
- `GET /api/jobs/call-dispatch`
- `POST /api/jobs/call-dispatch`
- `POST /api/leads/manual`
- `POST /api/leads/:leadId/site-visit`
- `GET /api/dashboard/founder-metrics`
- `GET /api/dashboard/leads`
- `POST /api/sarvam/stt`
- `POST /api/sarvam/chat`
- `POST /api/sarvam/tts`
- `POST /api/sarvam/assistant-turn`
- `GET|POST /api/twilio/voice`
- `POST /api/twilio/status`

## Local Setup

1. Install dependencies.

```bash
npm install
```

2. Copy env template and fill minimal values.

```bash
cp .env.example .env
```

3. Generate Prisma client.

```bash
npm run prisma:generate
```

4. Apply DB migrations.

```bash
npx prisma migrate deploy
```

5. Optional seed step (currently no-op).

```bash
npm run prisma:seed
```

6. Run local server.

```bash
npm run dev
```

7. If you are using Twilio number mode, run the included media bridge in a separate process.

```bash
npm run twilio:bridge
```

## Minimal Environment Variables

- `DATABASE_URL` (for Prisma commands)
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY`
- `SARVAM_API_KEY` (required for Sarvam APIs; also used for call dispatch when `SARVAM_CALL_API_KEY` is not set)
- One outbound-call mode:
- `SARVAM_CALL_DISPATCH_URL` (preferred) or `SARVAM_CALL_BASE_URL` (fallback) plus `SARVAM_CALL_AGENT_ID`
- or `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `TWILIO_MEDIA_STREAM_URL`
- Optional in direct Sarvam mode: `SARVAM_CALL_API_KEY`, `SARVAM_CALL_FROM_NUMBER_ID`, `SARVAM_CALL_AUTH_HEADER`, `SARVAM_CALL_AUTH_SCHEME`

Optional hardening variables:
- `SUPABASE_SERVICE_ROLE_KEY`
- `SUPABASE_SECRET_KEY`
- `N8N_WEBHOOK_SECRET`
- `N8N_DISPATCH_SECRET` (or legacy `CRON_JOB_SECRET`)
- `SARVAM_ROUTE_SECRET` (if set, Sarvam routes require `Authorization: Bearer ...` or `x-sarvam-secret`)
- `TWILIO_ROUTE_SECRET` (if set, Twilio voice/status routes require the signed route token)

For production server routes and scheduled jobs, provide `SUPABASE_SERVICE_ROLE_KEY` or `SUPABASE_SECRET_KEY` so backend reads/writes do not run under anon/publishable permissions.

`OPENAI_API_KEY` is optional and only needed for Hindi-to-English translation fallback.

Call dispatch resolution order:

- If `SARVAM_CALL_DISPATCH_URL` or `SARVAM_CALL_BASE_URL` is configured, backend dispatch uses that direct provider bridge.
- Otherwise, if Twilio env vars are configured, backend creates an outbound Twilio call and serves TwiML from `/api/twilio/voice`.
- Twilio mode still requires a media bridge WebSocket service to connect the live call audio to Sarvam.

## n8n Integration

Forward call-ended events to:

- `POST {NEXT_APP_URL}/api/webhooks/call-ended`
- Optional header: `x-webhook-secret: <N8N_WEBHOOK_SECRET>` (only if you configured that secret)

If using n8n for dispatch triggering, call:

- `POST {NEXT_APP_URL}/api/jobs/call-dispatch`
- Optional header: `Authorization: Bearer <N8N_DISPATCH_SECRET>` (only if you configured that secret)

If using Twilio mode, Twilio will hit:

- `POST {NEXT_APP_URL}/api/twilio/voice`
- `POST {NEXT_APP_URL}/api/twilio/status`

## Sarvam Voice Assistant Endpoints

These are backend-only routes that call Sarvam APIs using `SARVAM_API_KEY`.

- `POST /api/sarvam/stt`: multipart form-data (`file` or `audio`) -> transcript
- `POST /api/sarvam/chat`: JSON chat messages -> chat completion + extracted assistant text
- `POST /api/sarvam/tts`: JSON text -> base64 audio output
- `POST /api/sarvam/assistant-turn`: single turn orchestration (`audioBase64` or `transcript` -> chat reply + TTS audio)
- `GET|POST /api/twilio/voice`: TwiML endpoint that attaches a Twilio call to your media bridge
- `POST /api/twilio/status`: fallback callback for failed / unanswered Twilio calls

The included bridge service lives at `src/server/twilio-media-bridge.ts` and can be started with `npm run twilio:bridge`.

If `SARVAM_ROUTE_SECRET` is configured, include one of:
- `Authorization: Bearer <SARVAM_ROUTE_SECRET>`
- `x-sarvam-secret: <SARVAM_ROUTE_SECRET>`
