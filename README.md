# 基拉 KIRA V2.2

KIRA is a mobile-friendly multi-provider AI workspace built on Cloudflare Workers and static assets.

## Features
- iPhone Safari responsive chat interface.
- Smart Auto mode with provider fallback.
- Select a specific configured provider.
- Multi-model discussion: query up to three configured providers in parallel.
- Per-provider live connection test at POST /api/test/{provider}.
- Health/configuration endpoint at GET /api/health.
- API credentials remain in Cloudflare Worker Secrets and are never sent to the browser.
- Request timeout, bounded conversation history, and readable provider error details.

## Supported providers and default models

| Provider | Secret | Default model |
|---|---|---|
| OpenAI GPT | OPENAI_API_KEY | gpt-4o-mini |
| Google Gemini | GEMINI_API_KEY | gemini-3.8-flash |
| Groq | GROQ_API_KEY | llama-3.3-70b-versatile |
| DeepSeek | DEEPSEEK_API_KEY | deepseek-chat |
| OpenRouter | OPENROUTER_API_KEY | meta-llama/llama-3.3-70b-instruct:free |

Provider models and free-tier availability can change. Set optional model overrides as Worker variables when needed.

## Configure Cloudflare Worker secrets

In Cloudflare Dashboard:
1. Open Workers & Pages and select the KIRA Worker.
2. Open Settings -> Variables and Secrets.
3. Add each provider key as a Secret using the exact variable name above.
4. Save changes and redeploy/restart the Worker if prompted.

Or use Wrangler CLI:
```bash
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put GROQ_API_KEY
npx wrangler secret put DEEPSEEK_API_KEY
npx wrangler secret put OPENROUTER_API_KEY
npx wrangler deploy
```
Only add providers you actually use. Never paste secret values into source code, GitHub, or public messages.

## API

### GET /api/health
Returns version and which provider secrets are configured. This does not prove that the upstream provider is reachable or that the account has remaining quota.

### POST /api/chat
```json
{
  "mode": "auto",
  "provider": "auto",
  "messages": [
    { "role": "user", "content": "你好，基拉" }
  ]
}
```
Use provider IDs openai, gemini, groq, deepseek, or openrouter to select one provider. Use provider=auto for fallback. Set mode=debate for parallel independent answers from up to three configured providers.

### POST /api/test/openai
Change the final path segment to gemini, groq, deepseek, or openrouter to test a provider. This performs a real upstream API request and may consume provider quota.


### OpenAI-compatible API (for Muse and other clients)

KIRA exposes an OpenAI-style API. Configure the following in Muse:

- Base URL: `https://free-ai-brain.huangbaoqiang1097.workers.dev/v1`
- API key: the value stored in Cloudflare as `KIRA_API_KEY`
- Model: `kira-auto` (automatic provider fallback), or a configured provider ID such as `openai`, `gemini`, `groq`, `deepseek`, or `openrouter`
- Chat endpoint: `POST /v1/chat/completions`
- Model list: `GET /v1/models`
- Streaming: currently disabled; set `stream=false`

Add `KIRA_API_KEY` as a Cloudflare Worker Secret before connecting Muse. Send it as `Authorization: Bearer YOUR_KIRA_API_KEY`. This access key is separate from provider keys. Never put any secret value in GitHub or share it in a public message.

Example request:
```bash
curl https://free-ai-brain.huangbaoqiang1097.workers.dev/v1/chat/completions \
  -H "Authorization: Bearer YOUR_KIRA_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"kira-auto","messages":[{"role":"user","content":"你好，基拉"}],"stream":false}'
```

## Local development

```bash
npm install
cp .dev.vars.example .dev.vars
# Add your own local keys to .dev.vars
npm run dev
```

Never commit .dev.vars.

## Deployment notes
The repository change alone does not deploy the Cloudflare Worker. After merging the KIRA V2 branch, make sure the Cloudflare Worker is connected to the main branch or run `npx wrangler deploy`. Then check /api/health and run a provider connection test.

Before making the service public, configure rate limiting/WAF, monitor provider usage and billing, and restrict abusive traffic. This starter does not include user accounts, persistent chat history, billing, or per-user quotas.
