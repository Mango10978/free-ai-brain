const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "Authorization, Content-Type"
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
  gemini: {
    label: "Google Gemini",
    key: "GEMINI_API_KEY",
    url: "https://generativelanguage.googleapis.com/v1beta/models",
    model: "GEMINI_MODEL",
    defaultModel: "gemini-2.0-flash",
    format: "gemini"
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
  }
};

function json(data, status) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: JSON_HEADERS
  });
}

function configuredProviders(env) {
  return Object.entries(PROVIDERS)
    .filter(function (entry) { return Boolean(env[entry[1].key]); })
    .map(function (entry) {
      const id = entry[0];
      const provider = entry[1];
      return {
        id: id,
        name: provider.label,
        model: env[provider.model] || provider.defaultModel,
        status: "configured"
      };
    });
}

function cleanMessages(body) {
  const source = Array.isArray(body.messages) ? body.messages : [];
  const messages = source
    .filter(function (item) {
      return item &&
        (item.role === "user" || item.role === "assistant") &&
        typeof item.content === "string" &&
        item.content.trim();
    })
    .slice(-20)
    .map(function (item) {
      return { role: item.role, content: item.content.slice(0, 10000) };
    });

  if (typeof body.message === "string" && body.message.trim()) {
    messages.push({ role: "user", content: body.message.trim().slice(0, 10000) });
  }
  return messages;
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(function () { controller.abort(); }, timeoutMs || 18000);
  try {
    return await fetch(url, Object.assign({}, options, { signal: controller.signal }));
  } catch (error) {
    if (error && error.name === "AbortError") {
      throw new Error("模型请求超时（30秒），请稍后重试或切换其他模型。");
    }
    throw new Error("无法连接模型服务：" + String(error && error.message || error));
  } finally {
    clearTimeout(timeout);
  }
}

async function callProvider(id, env, messages, systemPrompt, timeoutMs) {
  const provider = PROVIDERS[id];
  if (!provider) throw new Error("不支持的模型：" + id);
  const key = env[provider.key];
  if (!key) throw new Error(provider.label + " 尚未配置 API 密钥。");

  const model = env[provider.model] || provider.defaultModel;
  let response;

  if (provider.format === "gemini") {
    const contents = messages.map(function (message) {
      return {
        role: message.role === "assistant" ? "model" : "user",
        parts: [{ text: message.content }]
      };
    });
    const endpoint = provider.url + "/" + encodeURIComponent(model) +
      ":generateContent?key=" + encodeURIComponent(key);
    response = await fetchWithTimeout(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: contents,
        generationConfig: { temperature: 0.5, maxOutputTokens: 2048 }
      })
    }, timeoutMs);
  } else {
    const endpoint = provider.url;
    const headers = {
      "content-type": "application/json",
      "authorization": "Bearer " + key
    };
    if (id === "openrouter") {
      headers["HTTP-Referer"] = "https://free-ai-brain.huangbaoqiang1097.workers.dev";
      headers["X-Title"] = "KIRA AI";
    }
    response = await fetchWithTimeout(endpoint, {
      method: "POST",
      headers: headers,
      body: JSON.stringify({
        model: model,
        messages: [{ role: "system", content: systemPrompt }].concat(messages),
        temperature: 0.5,
        max_tokens: 2048
      })
    }, timeoutMs);
  }

  const payload = await response.json().catch(function () { return {}; });
  if (!response.ok) {
    const detail = payload && payload.error && payload.error.message
      ? payload.error.message
      : payload && payload.message
        ? payload.message
        : "HTTP " + response.status;
    throw new Error(provider.label + " 返回错误：" + String(detail).slice(0, 350));
  }

  let answer = "";
  if (provider.format === "gemini") {
    const parts = payload && payload.candidates &&
      payload.candidates[0] && payload.candidates[0].content &&
      payload.candidates[0].content.parts;
    answer = Array.isArray(parts)
      ? parts.map(function (part) { return part.text || ""; }).join("").trim()
      : "";
    if (!answer && payload && payload.promptFeedback && payload.promptFeedback.blockReason) {
      throw new Error("Gemini 请求被安全策略拦截：" + payload.promptFeedback.blockReason);
    }
  } else {
    answer = payload && payload.choices && payload.choices[0] &&
      payload.choices[0].message && payload.choices[0].message.content;
    if (typeof answer !== "string") answer = "";
    answer = answer.trim();
  }

  if (!answer) throw new Error(provider.label + " 返回了空内容，请检查模型名称或服务状态。");
  return { provider: provider.label, providerId: id, model: model, text: answer };
}

async function handleChat(request, env) {
  let body;
  try {
    body = await request.json();
  } catch (error) {
    return json({ error: "请求内容不是有效 JSON。" }, 400);
  }

  const messages = cleanMessages(body);
  if (!messages.length || messages[messages.length - 1].role !== "user") {
    return json({ error: "请先输入问题，再发送给 KIRA。" }, 400);
  }

  const available = configuredProviders(env);
  if (!available.length) {
    return json({
      error: "尚未配置任何模型 API Key。请在 Cloudflare Worker Secrets 中添加至少一个密钥。",
      code: "NO_PROVIDER_CONFIGURED"
    }, 503);
  }

  const mode = body.mode === "debate" ? "debate" : "auto";
  const systemPrompt = typeof body.systemPrompt === "string" && body.systemPrompt.trim()
    ? body.systemPrompt.slice(0, 2000)
    : "你是基拉 KIRA，一个可靠的多模型 AI 助手。请使用用户的语言回答，准确、清晰、实用；不确定时明确说明，不要编造事实。";

  if (mode === "debate") {
    const chosen = available.slice(0, 3);
    const results = await Promise.allSettled(chosen.map(function (item) {
      return callProvider(item.id, env, messages, systemPrompt, 22000);
    }));
    const answers = results.filter(function (item) {
      return item.status === "fulfilled";
    }).map(function (item) { return item.value; });
    const failed = results.filter(function (item) {
      return item.status === "rejected";
    }).map(function (item) {
      return String(item.reason && item.reason.message || "模型请求失败");
    });

    if (!answers.length) {
      return json({ error: "所有已配置模型均调用失败。", details: failed }, 502);
    }
    return json({ mode: mode, answers: answers, failed: failed });
  }

  const requested = typeof body.provider === "string" ? body.provider : "auto";
  let candidates = available;
  if (requested !== "auto") {
    candidates = available.filter(function (item) { return item.id === requested; });
    if (!candidates.length) {
      return json({
        error: "所选模型未配置或不受支持：" + requested,
        code: "PROVIDER_NOT_CONFIGURED",
        configured: available.map(function (item) { return item.id; })
      }, 400);
    }
  }

  const failures = [];
  const deadline = Date.now() + 45000;
  for (const item of candidates) {
    const remaining = deadline - Date.now();
    if (remaining <= 1000) break;
    try {
      const result = await callProvider(item.id, env, messages, systemPrompt, Math.min(18000, remaining));
      return json({
        mode: mode,
        provider: result.provider,
        providerId: result.providerId,
        model: result.model,
        text: result.text,
        fallback: failures
      });
    } catch (error) {
      failures.push(String(error && error.message || error));
      if (requested !== "auto") break;
    }
  }

  return json({
    error: "模型调用失败，没有获得 AI 回复。",
    details: failures,
    hint: "请检查 API Key、账户额度、模型名称及 Cloudflare Worker 日志。"
  }, 502);
}

async function testProvider(id, env) {
  if (!PROVIDERS[id]) return json({ ok: false, error: "不支持的模型。" }, 404);
  if (!env[PROVIDERS[id].key]) {
    return json({
      ok: false,
      error: "缺少 " + PROVIDERS[id].key + "。请在 Cloudflare Worker Settings > Variables and Secrets 中添加。",
      code: "PROVIDER_NOT_CONFIGURED"
    }, 503);
  }
  try {
    const result = await callProvider(
      id,
      env,
      [{ role: "user", content: "请只回复：KIRA连接成功" }],
      "你是 KIRA 连接测试助手。请简短回答。"
    );
    return json({
      ok: true,
      provider: result.provider,
      model: result.model,
      reply: result.text
    });
  } catch (error) {
    return json({ ok: false, error: String(error && error.message || error) }, 502);
  }
}


async function handleOpenAICompatible(request, env) {
  const apiKey = env.KIRA_API_KEY;
  if (!apiKey) {
    return json({
      error: { message: "KIRA_API_KEY 尚未配置。请在 Cloudflare Worker Secrets 中添加访问密钥。", type: "server_error", code: "API_KEY_NOT_CONFIGURED" }
    }, 503);
  }

  const authorization = request.headers.get("authorization") || "";
  if (authorization !== "Bearer " + apiKey) {
    return json({
      error: { message: "无效的 API Key。请使用 KIRA_API_KEY 作为 Bearer Token。", type: "authentication_error", code: "INVALID_API_KEY" }
    }, 401);
  }

  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/v1/models") {
    const configured = configuredProviders(env);
    const data = [{ id: "kira-auto", object: "model", owned_by: "kira" }]
      .concat(configured.map(function (item) {
        return { id: item.id, object: "model", owned_by: "kira", name: item.name, upstream_model: item.model };
      }));
    return json({ object: "list", data: data });
  }

  let body;
  try {
    body = await request.json();
  } catch (error) {
    return json({ error: { message: "请求内容不是有效 JSON。", type: "invalid_request_error" } }, 400);
  }

  if (body.stream === true) {
    return json({ error: { message: "当前 KIRA API 暂不支持 stream=true，请关闭流式输出。", type: "invalid_request_error", code: "STREAM_NOT_SUPPORTED" } }, 400);
  }

  const source = Array.isArray(body.messages) ? body.messages : [];
  const systemMessage = source.find(function (item) {
    return item && item.role === "system" && typeof item.content === "string";
  });
  const messages = source.filter(function (item) {
    return item && (item.role === "user" || item.role === "assistant") &&
      typeof item.content === "string" && item.content.trim();
  }).slice(-20).map(function (item) {
    return { role: item.role, content: item.content.slice(0, 10000) };
  });

  const model = typeof body.model === "string" ? body.model : "kira-auto";
  let provider = typeof body.provider === "string" ? body.provider : "auto";
  if (provider === "auto" && Object.prototype.hasOwnProperty.call(PROVIDERS, model)) {
    provider = model;
  }
  if (provider === "auto" && model !== "kira-auto") {
    Object.keys(PROVIDERS).some(function (id) {
      const configuredModel = env[PROVIDERS[id].model] || PROVIDERS[id].defaultModel;
      if (configuredModel === model) {
        provider = id;
        return true;
      }
      return false;
    });
  }

  const internalRequest = new Request("https://kira.internal/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      mode: "auto",
      provider: provider,
      systemPrompt: systemMessage ? systemMessage.content : undefined,
      messages: messages
    })
  });
  const upstream = await handleChat(internalRequest, env);
  const result = await upstream.json().catch(function () { return {}; });
  if (!upstream.ok) {
    return json({
      error: {
        message: result.error || "KIRA 模型调用失败。",
        type: "api_error",
        code: result.code || "UPSTREAM_ERROR",
        details: result.details || []
      }
    }, upstream.status);
  }

  return json({
    id: "chatcmpl-kira-" + Date.now(),
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: result.model || model,
    choices: [{
      index: 0,
      message: { role: "assistant", content: result.text || "" },
      finish_reason: "stop"
    }],
    usage: null,
    kira: {
      provider: result.provider,
      provider_id: result.providerId,
      fallback: result.fallback || []
    }
  });
}
\nexport default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: JSON_HEADERS });
    }
    if ((request.method === "GET" || request.method === "POST") &&
        (url.pathname === "/v1/models" || url.pathname === "/v1/chat/completions")) {
      if (url.pathname === "/v1/models" && request.method === "GET") {
        return handleOpenAICompatible(request, env);
      }
      if (url.pathname === "/v1/chat/completions" && request.method === "POST") {
        return handleOpenAICompatible(request, env);
      }
    }
    if (request.method === "GET" && url.pathname === "/api/health") {
      const providers = configuredProviders(env);
      return json({
        ok: true,
        app: "基拉 KIRA",
        version: "KIRA V2.2",
        providers: providers,
        capabilities: ["auto-fallback", "provider-selection", "group-discussion", "provider-test"],
        note: providers.length
          ? "密钥已配置；模型是否在线需要实际发送请求验证。"
          : "没有配置模型密钥，聊天功能暂不可用。"
      });
    }

    if (request.method === "POST" && url.pathname.indexOf("/api/test/") === 0) {
      return testProvider(url.pathname.slice("/api/test/".length), env);
    }

    if (request.method === "POST" && url.pathname === "/api/chat") {
      return handleChat(request, env);
    }

    if (url.pathname.indexOf("/api/") === 0) {
      return json({ error: "API 接口不存在。" }, 404);
    }

    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("KIRA static assets are not configured.", { status: 503 });
  }
};