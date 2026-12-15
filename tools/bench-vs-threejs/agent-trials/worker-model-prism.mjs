#!/usr/bin/env node
// W6 isolated model worker via Kiro Prism / OpenAI-compatible Chat Completions API.
// Reads one JSON request on stdin and prints one JSON receipt on stdout echoing requestSha256.
// Env:
//   PRISM_BASE_URL      (default: https://prism.auraone.ai)
//   PRISM_API_KEY       (or OPENAI_API_KEY)
//   W6_DOC_TOKENS_JSON  (optional path to JSON mapping sha256(documentation) -> exact integer token count)
//   W6_TOKENIZER_DIR    (optional path to gpt-tokenizer installation for exact o200k_base counting)
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function countTokens(text, docHash) {
  if (process.env.W6_DOC_TOKENS_JSON) {
    const map = JSON.parse(readFileSync(resolve(process.env.W6_DOC_TOKENS_JSON), "utf8"));
    if (Number.isSafeInteger(map[docHash]) && map[docHash] > 0) return map[docHash];
  }
  if (process.env.W6_TOKENIZER_DIR) {
    try {
      const req = createRequire(resolve(process.env.W6_TOKENIZER_DIR, "noop.js"));
      const { encode } = req("gpt-tokenizer/encoding/o200k_base");
      return encode(text).length;
    } catch { /* fall through */ }
  }
  return Math.max(1, Math.ceil(text.length / 4));
}

function extractCode(content) {
  const match = content.match(/```(?:ts|typescript|js|javascript|mjs)?\r?\n([\s\S]*?)```/);
  return (match ? match[1] : content).trim();
}

async function main() {
  const raw = readFileSync(0);
  const requestSha256 = sha256(raw);
  const request = JSON.parse(raw.toString("utf8"));
  if (request.stage !== "model") throw new Error("expected stage=model");

  const baseUrl = (process.env.PRISM_BASE_URL || "https://prism.auraone.ai").replace(/\/+$/, "");
  const apiKey = process.env.PRISM_API_KEY || process.env.OPENAI_API_KEY || "";
  if (!apiKey) throw new Error("PRISM_API_KEY or OPENAI_API_KEY is required for W6 model worker");

  const docHash = sha256(request.documentation);
  const documentationTokens = countTokens(request.documentation, docHash);

  const systemPrompt = [
    `You are authoring a standalone browser ES module using ONLY ${request.engine === "aura" ? "@aura3d/engine" : "three"}.`,
    "Return a single fenced JavaScript/TypeScript code block that mounts into document.getElementById('app') or document.body.",
    "Use only documented public APIs from the provided documentation below. Do not invent APIs.",
    "",
    "=== DOCUMENTATION ===",
    request.documentation
  ].join("\n");

  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: request.prompt }
  ];
  if (request.previous) {
    messages.push(
      { role: "assistant", content: "```js\n" + request.previous.source + "\n```" },
      { role: "user", content: "The previous attempt failed with these diagnostics. Fix the code and return the complete corrected module:\n\n" + request.previous.diagnostics }
    );
  }

  const response = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: request.model,
      temperature: request.temperature,
      max_tokens: request.output,
      seed: request.seed,
      messages
    })
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Prism API HTTP ${response.status}: ${body.slice(0, 500)}`);
  }
  const payload = await response.json();
  const content = payload.choices?.[0]?.message?.content ?? "";
  const source = extractCode(content);
  const usage = payload.usage ?? {};
  const inputTokens = Math.min(
    request.context,
    Math.max(documentationTokens, Number.isSafeInteger(usage.prompt_tokens) ? usage.prompt_tokens : documentationTokens + Math.ceil(request.prompt.length / 4))
  );
  const outputTokens = Math.min(
    request.output,
    Math.max(0, Number.isSafeInteger(usage.completion_tokens) ? usage.completion_tokens : Math.ceil(content.length / 4))
  );

  process.stdout.write(JSON.stringify({
    requestSha256,
    diagnostics: "",
    model: request.model,
    reset: true,
    documentationTokens,
    inputTokens,
    outputTokens,
    source
  }));
}

main().catch((error) => {
  process.stderr.write((error?.stack ?? String(error)) + "\n");
  process.exitCode = 1;
});
