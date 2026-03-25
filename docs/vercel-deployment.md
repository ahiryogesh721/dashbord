# Deploy to Vercel (Next.js + Supabase)

This project can be deployed directly to Vercel and uses Supabase Postgres for persistence.

## 1) Prerequisites

- A Git repository with this project pushed (GitHub/GitLab/Bitbucket)
- A Supabase project (or compatible PostgreSQL instance)
- A Vercel account

## 2) Environment Variables

Set these in Vercel Project Settings -> Environment Variables:

- `DATABASE_URL`: connection string used by Prisma migrations/seed
- `NEXT_PUBLIC_SUPABASE_URL`: your Supabase project URL
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY`: publishable key used by backend Supabase client in minimal setup
- `SARVAM_API_KEY`
- One outbound-call mode:
- direct Sarvam bridge: `SARVAM_CALL_DISPATCH_URL` (preferred) or `SARVAM_CALL_BASE_URL`, `SARVAM_CALL_AGENT_ID`
- or Twilio number mode: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `TWILIO_MEDIA_STREAM_URL`
- Optional in direct Sarvam mode: `SARVAM_CALL_API_KEY`, `SARVAM_CALL_FROM_NUMBER_ID`, `SARVAM_CALL_AUTH_HEADER`, `SARVAM_CALL_AUTH_SCHEME`

Optional hardening variables:
- `SUPABASE_SERVICE_ROLE_KEY`
- `SUPABASE_SECRET_KEY`
- `N8N_WEBHOOK_SECRET`
- `N8N_DISPATCH_SECRET` (legacy fallback: `CRON_JOB_SECRET`)
- `TWILIO_ROUTE_SECRET`
- Optional for Hindi translation fallback: `OPENAI_API_KEY`

For backend jobs (`/api/jobs/call-dispatch`) and server-side dashboard reads, configure `SUPABASE_SERVICE_ROLE_KEY` or `SUPABASE_SECRET_KEY`.

Example keys only (do not use real secrets in docs):

```env
DATABASE_URL=postgresql://user:password@host:5432/postgres?sslmode=require
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY=your-publishable-key
SARVAM_API_KEY=your-sarvam-api-key
SARVAM_CALL_DISPATCH_URL=https://your-sarvam-call-endpoint.com/api/v1/calls/dispatch
SARVAM_CALL_AGENT_ID=your-sarvam-agent-id
SARVAM_CALL_FROM_NUMBER_ID=1720
```

If you use Twilio number mode instead of direct Sarvam dispatch:

```env
TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
TWILIO_AUTH_TOKEN=your-twilio-auth-token
TWILIO_FROM_NUMBER=+15551234567
TWILIO_MEDIA_STREAM_URL=wss://your-media-bridge.example.com/twilio/media
TWILIO_ROUTE_SECRET=replace-with-a-shared-secret
```

## 3) Create the Vercel Project

1. Go to Vercel -> `Add New...` -> `Project`
2. Import your repository
3. Keep framework as `Next.js` (auto-detected)
4. Add the environment variables above
5. Click `Deploy`

## 4) Apply Schema + Seed

Run migrations from this repo so schema stays in sync:

```powershell
npx prisma migrate deploy
```

Optional seed step (currently no-op):

```powershell
npm run prisma:seed
```

## 5) Point n8n to Vercel

Update n8n webhook target to:

- `POST https://<your-vercel-domain>/api/webhooks/call-ended`
- Optional header: `x-webhook-secret: <same value as N8N_WEBHOOK_SECRET>` if secret is configured

If you use Twilio number mode, note:

- This Next.js app can serve `/api/twilio/voice` and `/api/twilio/status`
- `TWILIO_MEDIA_STREAM_URL` must point to a separate always-on WebSocket media bridge
- Vercel alone is not the media bridge for bidirectional Twilio audio streaming
- This repo now includes a bridge service you can run separately with `npm run twilio:bridge`

## 6) Verify Deployment

1. Open `https://<your-vercel-domain>/api/dashboard/founder-metrics`
2. Send a test webhook to `/api/webhooks/call-ended`
3. Confirm new lead/follow-up records in your database

## 7) Ongoing Deploys

- Code push -> Vercel auto-deploys
- For schema changes, run `npx prisma migrate deploy` against the target database before or during release.

### Important: remove legacy Vercel cron configuration

If you previously deployed with a `crons` config, Vercel may still show cron notices until the project is redeployed with the current repo state and any old cron jobs are removed in Vercel dashboard.

- Vercel Project -> Settings -> Cron Jobs -> remove old entries
- Redeploy latest commit (this repo now ships `vercel.json` with no `crons`)

## 8) Scheduler

For now, scheduling should run from n8n (not Vercel cron/GitHub Actions cron):

- n8n schedule every 5 minutes
- n8n HTTP request -> `POST https://<your-domain>/api/jobs/call-dispatch`
- Optional header: `Authorization: Bearer <N8N_DISPATCH_SECRET>` if secret is configured
