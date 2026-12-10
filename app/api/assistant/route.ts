import { assistantSystemPrompt } from "@/lib/assistantPrompt";

/**
 * Мост между интерфейсом и любым OpenAI-совместимым провайдером.
 *
 * Приложение не привязано к конкретному сервису: адрес, ключ и модель берутся
 * из переменных окружения. Подходит OpenAI, OpenRouter, Groq, локальный
 * Ollama или любой другой сервер с эндпоинтом /chat/completions.
 *
 *   AI_API_KEY   — ключ провайдера (обязателен, иначе помощник выключен)
 *   AI_BASE_URL  — адрес API, по умолчанию https://api.openai.com/v1
 *   AI_MODEL     — модель, по умолчанию gpt-4o-mini
 *
 * Ключ никогда не покидает сервер: браузер обращается только сюда.
 */
export const runtime = "nodejs";

type ChatMessage = { role: "user" | "assistant"; content: string };

const MAX_MESSAGES = 24;
const MAX_CHARS_PER_MESSAGE = 4000;
const MAX_TOTAL_CHARS = 12000;
const RATE_LIMIT_REQUESTS = 20;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const UPSTREAM_TIMEOUT_MS = 45_000;

// Ограничение частоты живёт в памяти процесса. Для одного сервера этого
// достаточно; при нескольких экземплярах счётчики будут независимыми.
const hits = new Map<string, { count: number; resetAt: number }>();

function rateLimited(ip: string) {
  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || entry.resetAt < now) {
    hits.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT_REQUESTS;
}

function json(status: number, payload: unknown) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function parseMessages(value: unknown): ChatMessage[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;

  const messages: ChatMessage[] = [];
  for (const item of value.slice(-MAX_MESSAGES)) {
    if (!item || typeof item !== "object") return null;
    const { role, content } = item as Record<string, unknown>;
    if (role !== "user" && role !== "assistant") return null;
    if (typeof content !== "string") return null;
    const text = content.trim();
    if (!text || text.length > MAX_CHARS_PER_MESSAGE) return null;
    messages.push({ role, content: text });
  }

  const total = messages.reduce((sum, message) => sum + message.content.length, 0);
  if (total > MAX_TOTAL_CHARS) return null;
  // Последнее слово должно быть за пользователем, иначе отвечать не на что.
  if (messages[messages.length - 1].role !== "user") return null;
  return messages;
}

export async function POST(request: Request) {
  const apiKey = process.env.AI_API_KEY || process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return json(503, { error: "not_configured" });
  }

  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "local";
  if (rateLimited(ip)) {
    return json(429, { error: "rate_limited" });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: "bad_request" });
  }

  const messages = parseMessages((body as { messages?: unknown } | null)?.messages);
  if (!messages) {
    return json(400, { error: "bad_request" });
  }

  const baseUrl = (process.env.AI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
  const model = process.env.AI_MODEL || "gpt-4o-mini";

  let upstream: Response;
  try {
    upstream = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        stream: true,
        temperature: 0.4,
        messages: [{ role: "system", content: assistantSystemPrompt }, ...messages],
      }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return json(502, { error: "upstream_unreachable" });
  }

  if (!upstream.ok || !upstream.body) {
    // Тело ошибки провайдера наружу не отдаём: там бывает служебная информация.
    console.error(`assistant: провайдер ответил ${upstream.status}`);
    return json(502, { error: "upstream_error" });
  }

  // Провайдер отдаёт SSE, а клиенту нужен просто текст — поэтому поток
  // разбирается по строкам и пересылается дальше кусками.
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  // Строка SSE может прийти разрезанной на два сетевых чанка. Поэтому держим
  // хвост в буфере и разбираем только завершённые строки — иначе на границах
  // терялись бы куски текста.
  let buffer = "";

  function takeText(): string {
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    let text = "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const data = trimmed.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      try {
        const parsed = JSON.parse(data);
        const delta = parsed?.choices?.[0]?.delta?.content;
        if (typeof delta === "string") text += delta;
      } catch {
        // Строка не является JSON (служебная или битая) — пропускаем.
      }
    }
    return text;
  }

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        const tail = takeText();
        if (tail) controller.enqueue(encoder.encode(tail));
        controller.close();
        return;
      }

      buffer += decoder.decode(value, { stream: true });
      const text = takeText();
      if (text) controller.enqueue(encoder.encode(text));
    },
    cancel() {
      void reader.cancel();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      // Nginx по умолчанию копит ответ, из-за этого текст появлялся бы целиком
      // в конце. Заголовок отключает буферизацию для этого ответа.
      "X-Accel-Buffering": "no",
    },
  });
}
