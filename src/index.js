const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store"
};

const PROVIDERS = {
  openai: {
    label: "OpenAI GPT",
    key: "OPENAI_API_KEY",
    url: "https://api.openai.com/v1/chat/completions",
    model: "OPENAI_MODEL",
    defaultModel: "gpt-4o-mini",
    format: "openai"
  },
  groq: {
    label: "Groq",
    key: "GROQ_API_KEY",
    url: "https://api.groq.com/openai/v1/chat/completions",
    model: "GROQ_MODEL",
    defaultModel: "llama-3.3-70b-versatile",
    format: "openai"
  },
  deepseek: {
    label: "DeepSeek",
    key: "DEEPSEEK_API_KEY",
    url: "https://api.deepseek.com/chat/completions",
    model: "DEEPSEEK_MODEL",
    defaultModel: "deepseek-chat",
    format: "openai"
  },
  openrouter: {
    label: "OpenRouter",
    key: "OPENROUTER_API_KEY",
    url: "https://openrouter.ai/api/v1/chat/completions",
    model: "OPENROUTER_MODEL",
    defaultModel: "meta-llama/llama-3.3-70b-instruct:free",
    format: "openai"
  },
  gemini: {
    label: "Gemini",
    key: "GEMINI_API_KEY",
    url: "https://generativelanguage.googleapis.com/v1beta/models",
    model: "GEMINI_MODEL",
    defaultModel: "gemini-2.0-flash",
    format: "gemini"
  }
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function configuredProviders(env) {
  return Object.entries(PROVIDERS)
    .filter(([name, p]) => Boolean(env[p.key]))
    .map(([name, p]) => ({
      id: name,
      name: p.label,
      model: env[p.model] || p.defaultModel,
      status: "configured"
    }));
}

function messagesFor(body) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const clean = messages
    .filter(m => m && ["user", "assistant"].includes(m.role) && typeof m.content === "string")
    .slice(-20)
    .map(m => ({ role: m.role, content: m.content.slice(0, 12000) }));
  if (typeof body.message === "string" && body.message.trim()) {
    clean.push({ role: "user", content: body.message.trim().slice(0, 12000) });
  }
  return clean;
}

async function callProvider(name, env, messages, systemPrompt) {
  const p = PROVIDERS[name];
  const key = env[p.key];
  if (!key) throw new Error(p.label + " API key is not configured");

  const model = env[p.model] || p.defaultModel;
  const allMessages = [
    { role: "system", content: systemPrompt },
    ...messages
  ];

  let response;
  if (p.format === "gemini") {
    const contents = allMessages
      .filter(m => m.role !== "system")
      .map(m => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }]
      }));
    const systemInstruction = { parts: [{ text: systemPrompt }] };
    response = await fetch(
      p.url + "/" + encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(key),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          systemInstruction,
          contents,
          generationConfig: { temperature: 0.5, maxOutputTokens: 2048 }
        })
      }
    );
  } else {
    response = await fetch(p.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + key,
        ...(name === "openrouter" ? { "HTTP-Referer": "https://free-ai-brain.pages.dev", "X-Title": "Free AI Brain" } : {})
      },
      body: JSON.stringify({
        model,
        messages: allMessages,
        temperature: 0.5,
        max_tokens: 2048
      })
    });
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = payload?.error?.message || payload?.message || ("HTTP " + response.status);
    throw new Error(p.label + ": " + String(detail).slice(0, 300));
  }

  const text = p.format === "gemini"
    ? payload?.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("").trim()
    : payload?.choices?.[0]?.message?.content;
  if (!text) throw new Error(p.label + " returned an empty response");
  return { provider: p.label, model, text };
}

async function handleChat(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Request body must be valid JSON." }, 400);
  }

  const messages = messagesFor(body);
  if (!messages.length || messages[messages.length - 1].role !== "user") {
    return json({ error: "Please provide a user message." }, 400);
  }

  const available = configuredProviders(env);
  if (!available.length) {
    return json({
      error: "No AI provider is configured yet. Add at least one provider API key as a Cloudflare Worker secret.",
      code: "NO_PROVIDER_CONFIGURED"
    }, 503);
  }

  const mode = body.mode === "debate" ? "debate" : "auto";
  const systemPrompt = typeof body.systemPrompt === "string"
    ? body.systemPrompt.slice(0, 2000)
    : "You are Free AI Brain, a helpful assistant. Answer accurately and clearly. State uncertainty instead of inventing facts.";

  if (mode === "debate") {
    const results = await Promise.allSettled(
      available.slice(0, 3).map(p => callProvider(p.id, env, messages, systemPrompt))
    );
    const answers = results
      .filter(r => r.status === "fulfilled")
      .map(r => r.value);
    if (!answers.length) {
      const errors = results.filter(r => r.status === "rejected").map(r => r.reason?.message || "Provider error");
      return json({ error: "All configured providers failed.", details: errors }, 502);
    }
    return json({
      mode,
      answers,
      failed: results.filter(r => r.status === "rejected").map(r => r.reason?.message || "Provider error")
    });
  }

  const failures = [];
  for (const p of available) {
    try {
      const result = await callProvider(p.id, env, messages, systemPrompt);
      return json({ mode, ...result, fallback: failures });
    } catch (error) {
      failures.push(String(error?.message || error));
    }
  }
  return json({ error: "All configured providers failed.", details: failures }, 502);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health" && request.method === "GET") {
      return json({
        ok: true,
        app: "基拉 KIRA",
        version: "KIRA V1.1",
        providers: configuredProviders(env),
        note: configuredProviders(env).length
          ? "Configured providers are listed; live availability is checked when a request is sent."
          : "No provider keys configured. Chat is unavailable until a key is added."
      });
    }

    if (url.pathname === "/api/test/openai" && request.method === "POST") {
      if (!env.OPENAI_API_KEY) {
        return json({
          ok: false,
          error: "OpenAI GPT is not configured: OPENAI_API_KEY is missing. Add OPENAI_API_KEY as a Cloudflare Worker secret.",
          code: "OPENAI_NOT_CONFIGURED"
        }, 503);
      }
      try {
        const result = await callProvider(
          "openai",
          env,
          [{ role: "user", content: "Reply with a short hello." }],
          "You are 基拉 KIRA, a helpful assistant. Answer briefly."
        );
        return json({ ok: true, provider: result.provider, model: result.model, reply: result.text });
      } catch (error) {
        return json({ ok: false, error: String(error?.message || error) }, 502);
      }
    }

    if (url.pathname === "/api/chat" && request.method === "POST") {
      return handleChat(request, env);
    }

    if (url.pathname.startsWith("/api/")) {
      return json({ error: "API route not found." }, 404);
    }

    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Free AI Brain assets are not configured.", { status: 503 });
  }
};
