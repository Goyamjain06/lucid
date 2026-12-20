// Lucid AI proxy: AWS Lambda (Node 20, ESM) behind a Function URL.
// The extension sends { task, system, user, schema, max_tokens }; this function
// holds the provider key, checks a shared token, calls the model and returns
// { ok: true, data } where data is the parsed JSON answer.
//
// PROVIDER env: "gemini" (default) | "anthropic" | "bedrock"
import { timingSafeEqual } from "node:crypto";

const PROVIDER = (process.env.PROVIDER || "gemini").toLowerCase();
const DEFAULT_MODELS = {
  gemini: "gemini-3.5-flash-lite", // gemini-2.5-flash is closed to new API keys
  anthropic: "claude-haiku-5-5",
  bedrock: "us.anthropic.claude-sonnet-5-5",
};
const MODEL_ID = process.env.MODEL_ID || DEFAULT_MODELS[PROVIDER];
const MAX_BODY_BYTES = 200 * 1024;
const MAX_OUTPUT_TOKENS = 16000;

// ---------- HTTP helpers ----------

function corsHeaders(origin) {
  const h = { "Content-Type": "application/json", Vary: "Origin" };
  if (typeof origin === "string" && origin.startsWith("chrome-extension://")) {
    h["Access-Control-Allow-Origin"] = origin;
    h["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    h["Access-Control-Allow-Headers"] = "Content-Type, x-lucid-token";
    h["Access-Control-Max-Age"] = "600";
  }
  return h;
}

const reply = (statusCode, origin, body) => ({
  statusCode,
  headers: corsHeaders(origin),
  body: body === undefined ? "" : JSON.stringify(body),
});

function tokenOk(given) {
  const expected = process.env.LUCID_TOKEN || "";
  if (!expected || typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

class UpstreamError extends Error {
  constructor(status, message, raw) {
    super(message);
    this.status = status;
    this.raw = raw;
  }
}

// ---------- JSON extraction ----------

function parseModelJson(text) {
  let t = String(text ?? "").trim();
  const fence = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) t = fence[1].trim();
  return JSON.parse(t);
}

const systemWithSchema = (system, schema) =>
  `${system || ""}\n\nRespond with ONLY valid JSON matching this schema: ${JSON.stringify(schema)}`.trim();

// ---------- Providers ----------

// Gemini's responseSchema is an OpenAPI subset: drop keywords it does not know.
function toGeminiSchema(s) {
  if (Array.isArray(s)) return s.map(toGeminiSchema);
  if (!s || typeof s !== "object") return s;
  const out = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === "additionalProperties" || k === "$schema") continue;
    out[k] = k === "properties"
      ? Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, toGeminiSchema(pv)]))
      : toGeminiSchema(v);
  }
  return out;
}

let geminiSchemaRejected = false; // remembered for the life of a warm container

async function callGemini({ system, user, schema, maxTokens }) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new UpstreamError(500, "GEMINI_API_KEY is not set on the function");
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL_ID}:generateContent`;

  const send = async (withSchema) => {
    const generationConfig = {
      temperature: 0.2,
      responseMimeType: "application/json",
      maxOutputTokens: maxTokens,
    };
    // 2.5 models: turn thinking off for latency. Gemini 3 configures thinking differently, so leave its default.
    if (MODEL_ID.startsWith("gemini-2.5")) generationConfig.thinkingConfig = { thinkingBudget: 0 };
    if (withSchema && schema) generationConfig.responseSchema = toGeminiSchema(schema);
    const res = await fetch(url, {
      method: "POST",
      // Key in a header, not the query string, so it never shows up in URL logs.
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemWithSchema(system, schema) }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig,
      }),
    });
    return { res, body: await res.text() };
  };

  let { res, body } = await send(!geminiSchemaRejected);
  if (res.status === 400 && !geminiSchemaRejected && /schema/i.test(body)) {
    geminiSchemaRejected = true; // fall back to prompt-only JSON
    ({ res, body } = await send(false));
  }
  if (!res.ok) throw new UpstreamError(res.status === 429 ? 429 : 502, `Gemini error ${res.status}`, body.slice(0, 2000));

  const json = JSON.parse(body);
  const cand = json.candidates?.[0];
  if (!cand) throw new UpstreamError(502, "Gemini returned no candidates", body.slice(0, 2000));
  if (cand.finishReason === "MAX_TOKENS") throw new UpstreamError(502, "Response was cut off (max_tokens)");
  return (cand.content?.parts || []).map((p) => p.text || "").join("");
}

async function callAnthropic({ system, user, schema, maxTokens }) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new UpstreamError(500, "ANTHROPIC_API_KEY is not set on the function");
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model: MODEL_ID,
      max_tokens: maxTokens,
      system: systemWithSchema(system, schema),
      messages: [{ role: "user", content: user }],
      ...(schema ? { output_config: { format: { type: "json_schema", schema } } } : {}),
    }),
  });
  const body = await res.text();
  if (!res.ok) throw new UpstreamError(res.status === 429 ? 429 : 502, `Anthropic error ${res.status}`, body.slice(0, 2000));
  const msg = JSON.parse(body);
  if (msg.stop_reason === "refusal") throw new UpstreamError(502, "The model declined this request");
  if (msg.stop_reason === "max_tokens") throw new UpstreamError(502, "Response was cut off (max_tokens)");
  return msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
}

let bedrockClient;
async function callBedrock({ system, user, schema, maxTokens }) {
  // The AWS SDK v3 ships with the nodejs20.x runtime, so no bundling is needed.
  const { BedrockRuntimeClient, ConverseCommand } = await import("@aws-sdk/client-bedrock-runtime");
  bedrockClient ??= new BedrockRuntimeClient({ region: process.env.AWS_REGION || "us-east-1" });
  const out = await bedrockClient.send(new ConverseCommand({
    modelId: MODEL_ID,
    system: [{ text: systemWithSchema(system, schema) }],
    messages: [{ role: "user", content: [{ text: user }] }],
    inferenceConfig: { maxTokens },
  }));
  if (out.stopReason === "max_tokens") throw new UpstreamError(502, "Response was cut off (max_tokens)");
  return (out.output?.message?.content || []).map((c) => c.text || "").join("");
}

const PROVIDERS = { gemini: callGemini, anthropic: callAnthropic, bedrock: callBedrock };

// ---------- Handler ----------

export const handler = async (event) => {
  const started = Date.now();
  const headers = Object.fromEntries(Object.entries(event.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
  const origin = headers.origin;
  const method = event.requestContext?.http?.method || event.httpMethod || "POST";
  const log = { task: null, inputChars: 0, latencyMs: 0, provider: PROVIDER, model: MODEL_ID, status: 0 };
  const done = (status, body) => {
    log.status = status;
    log.latencyMs = Date.now() - started;
    console.log(JSON.stringify(log));
    return reply(status, origin, body);
  };

  if (method === "OPTIONS") return done(204);
  if (method !== "POST") return done(405, { ok: false, error: "Use POST" });

  const raw = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : event.body || "";
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) return done(413, { ok: false, error: "Body over 200 KB" });
  if (!tokenOk(headers["x-lucid-token"])) return done(401, { ok: false, error: "Bad or missing x-lucid-token" });

  let req;
  try {
    req = JSON.parse(raw);
  } catch {
    return done(400, { ok: false, error: "Body must be JSON" });
  }
  const { task, system, user, schema } = req || {};
  log.task = typeof task === "string" ? task.slice(0, 40) : null;
  if (typeof user !== "string" || !user) return done(400, { ok: false, error: "Missing 'user'" });
  log.inputChars = (system?.length || 0) + user.length;
  const maxTokens = Math.min(Math.max(parseInt(req.max_tokens, 10) || 4000, 1), MAX_OUTPUT_TOKENS);

  const call = PROVIDERS[PROVIDER];
  if (!call) return done(500, { ok: false, error: `Unknown PROVIDER ${PROVIDER}` });

  let text;
  try {
    text = await call({ system, user, schema, maxTokens });
  } catch (e) {
    const status = e instanceof UpstreamError ? e.status : 502;
    log.error = String(e?.message || e).slice(0, 300);
    return done(status, { ok: false, error: log.error, ...(e?.raw ? { raw: e.raw } : {}) });
  }

  try {
    return done(200, { ok: true, data: parseModelJson(text), provider: PROVIDER, model: MODEL_ID });
  } catch {
    log.error = "model output was not valid JSON";
    return done(502, { ok: false, error: log.error, raw: text });
  }
};
