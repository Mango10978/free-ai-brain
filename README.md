# Free AI Brain V1.0

A mobile-friendly multi-provider AI workspace built with Cloudflare Workers and static assets.

## Features

- iPhone Safari-friendly responsive chat UI.
- Smart Auto mode: tries configured providers in priority order (Groq, DeepSeek, OpenRouter, Gemini).
- AI Group Discussion mode: asks up to three configured providers in parallel and displays their independent answers.
- Provider credentials stay server-side in Cloudflare Worker Secrets.
- Health endpoint: `GET /api/health`.
- Chat endpoint: `POST /api/chat`.
- No fake AI responses: if no provider key is configured, the API returns `503 NO_PROVIDER_CONFIGURED`.

## Requirements

- Node.js 20 or newer.
- A Cloudflare account.
- At least one provider API key to receive real AI responses. Provider free tiers, availability, and limits are controlled by each provider and may change.

## Local development

```bash
npm install
cp .dev.vars.example .dev.vars
# Edit .dev.vars and add at least one real API key.
npm run dev
```

Never commit `.dev.vars` or real API keys.

## Deploy to Cloudflare Workers

1. Install dependencies: `npm install`
2. Authenticate: `npx wrangler login`
3. Set at least one provider secret (example):

```bash
npx wrangler secret put GROQ_API_KEY
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put OPENROUTER_API_KEY
npx wrangler secret put DEEPSEEK_API_KEY
```

Only configure the providers you intend to use. Optional model overrides can be set with `[vars]` in `wrangler.toml` or as environment variables. Do not put secret values in `wrangler.toml`.

4. Run locally: `npx wrangler dev`
5. Deploy: `npx wrangler deploy`

The deployed Worker URL is shown by Wrangler. Open it in Safari on iPhone.

## API

### GET /api/health

Returns app version and the list of providers for which a secret is configured. This is a configuration check, not a live upstream availability guarantee.

### POST /api/chat

Example:

```json
{
  "mode": "auto",
  "messages": [
    { "role": "user", "content": "Explain what an API is." }
  ]
}
```

Use `mode: "debate"` for parallel independent answers from up to three configured providers.

## Security and production notes

- API keys are read only from Worker environment secrets and are never returned by the API.
- The frontend does not store chat history persistently.
- This starter includes basic request validation and bounded message history, but it is not a complete public multi-tenant production service.
- Before sharing a public deployment widely, configure Cloudflare rate limiting/WAF rules for `/api/chat`, set usage limits with each AI provider, and monitor logs and billing.
- Do not expose this Worker as an unrestricted public proxy.
- Free model tiers and model names may change. Update the model environment variables when a provider retires a model.

## Current V1.0 limitations

- Group Discussion displays separate model answers; it does not yet run a second synthesis round.
- No account system, persistent chat history, database, billing, or admin dashboard.
- Provider availability is verified only when a chat request is made.
- No provider key is included in this repository. Real AI calls require your own provider key(s).
