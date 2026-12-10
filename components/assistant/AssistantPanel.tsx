"use client";

import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { usePathname } from "next/navigation";
import { Loader2, RotateCcw, Send, Sparkles, X } from "lucide-react";

type Role = "user" | "assistant";
type Message = { id: string; role: Role; content: string };

const SUGGESTIONS = [
  "Помоги составить заказ на укладку плитки",
  "Как выбрать специалиста?",
  "Куда добавить свой проект?",
];

const ERRORS: Record<string, string> = {
  rate_limited: "Слишком много сообщений подряд. Подождите пару минут и попробуйте снова.",
  bad_request: "Не удалось отправить сообщение. Попробуйте ещё раз.",
  upstream_error: "Помощник временно недоступен. Попробуйте чуть позже.",
  upstream_unreachable: "Помощник временно недоступен. Попробуйте чуть позже.",
};

// Переписка живёт в sessionStorage: переживает перезагрузку и переходы, но
// закрывается вместе с вкладкой — помощник не копит историю на устройстве.
const STORAGE_KEY = "umelo-assistant-v1";
const MAX_STORED_MESSAGES = 40;
const MAX_STORED_CHARS = 12000;
const INPUT_MAX_CHARS = 4000;
const INPUT_MAX_HEIGHT = 112;

let sequence = 0;
const nextId = () => `m${++sequence}`;

/**
 * Помощник UMELO: кнопка в углу и панель чата.
 *
 * Ответ приходит потоком — текст появляется по мере генерации, а не целиком в
 * конце. Если на сервере не задан ключ провайдера, панель не ломается, а
 * объясняет, какую переменную окружения добавить.
 */
export function AssistantPanel() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notConfigured, setNotConfigured] = useState(false);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const launcherRef = useRef<HTMLButtonElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const restoredRef = useRef(false);

  // В чате кнопка перекрывает поле ввода, а в «Моих заказах» — плавающую
  // кнопку нового заказа. Там помощник не показываем: он не должен мешать
  // главному действию экрана.
  const hidden = pathname.startsWith("/chats/") || pathname === "/my-orders";

  // История восстанавливается после монтирования, а не в useState: начальный
  // HTML на сервере всегда пустой, иначе React ругался бы на расхождение.
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;

      const restored: Message[] = [];
      for (const item of parsed) {
        if (!item || typeof item !== "object") continue;
        const { role, content } = item as Record<string, unknown>;
        if ((role === "user" || role === "assistant") && typeof content === "string" && content.trim()) {
          restored.push({ id: nextId(), role, content });
        }
      }
      if (restored.length > 0) setMessages(restored);
    } catch {
      // Приватный режим или испорченное значение — просто начинаем заново.
    } finally {
      // Только после попытки восстановления эффект сохранения имеет смысл:
      // иначе первый проход затёр бы историю пустым списком.
      restoredRef.current = true;
    }
  }, []);

  // Сохраняем только законченные сообщения и только когда ответ не идёт:
  // иначе на диск попадали бы куски потока. Хвост старых сообщений отрезаем,
  // чтобы запись не росла бесконечно.
  useEffect(() => {
    if (!restoredRef.current || sending) return;

    const finished = messages.filter((message) => message.content.trim());
    const kept: Message[] = [];
    let total = 0;
    for (let i = finished.length - 1; i >= 0; i--) {
      const message = finished[i];
      if (kept.length >= MAX_STORED_MESSAGES) break;
      total += message.content.length;
      if (total > MAX_STORED_CHARS) break;
      kept.unshift(message);
    }

    try {
      if (kept.length > 0) {
        sessionStorage.setItem(
          STORAGE_KEY,
          JSON.stringify(kept.map(({ role, content }) => ({ role, content })))
        );
      } else {
        sessionStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // Нет доступа к хранилищу — история просто не переживёт перезагрузку.
    }
  }, [messages, sending]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // Поле ввода растёт под текст до предела, дальше появляется прокрутка.
  useEffect(() => {
    const field = inputRef.current;
    if (!field || !open) return;
    field.style.height = "auto";
    field.style.height = `${Math.min(field.scrollHeight, INPUT_MAX_HEIGHT)}px`;
  }, [input, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, sending]);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Ушли на экран, где помощник скрыт, — панель не должна висеть «открытой»
  // и снова появляться при возврате.
  useEffect(() => {
    if (hidden) setOpen(false);
  }, [hidden]);

  async function send(text: string) {
    const content = text.trim();
    if (!content || sending) return;

    setError(null);
    setInput("");
    const userMessage: Message = { id: nextId(), role: "user", content };
    const replyId = nextId();
    const history = [...messages, userMessage];

    setMessages([...history, { id: replyId, role: "assistant", content: "" }]);
    setSending(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: history.map(({ role, content: text }) => ({ role, content: text })),
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        let code = "";
        try {
          code = ((await response.json()) as { error?: string }).error ?? "";
        } catch {
          // Тело не JSON — покажем общий текст ошибки.
        }
        if (code === "not_configured") {
          setNotConfigured(true);
          setMessages(history);
        } else {
          setError(ERRORS[code] ?? "Что-то пошло не так. Попробуйте ещё раз.");
          setMessages(history);
        }
        return;
      }

      const reader = response.body?.getReader();
      if (!reader) {
        setError(ERRORS.upstream_error);
        setMessages(history);
        return;
      }

      const decoder = new TextDecoder();
      let acc = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += decoder.decode(value, { stream: true });
        setMessages((prev) => prev.map((message) => (message.id === replyId ? { ...message, content: acc } : message)));
      }

      if (!acc.trim()) {
        setError("Помощник промолчал. Попробуйте переформулировать вопрос.");
        setMessages(history);
      }
    } catch (caught) {
      if ((caught as Error).name !== "AbortError") {
        setError(ERRORS.upstream_unreachable);
        setMessages(history);
      }
    } finally {
      setSending(false);
      abortRef.current = null;
    }
  }

  function reset() {
    abortRef.current?.abort();
    setMessages([]);
    setError(null);
    setNotConfigured(false);
    setSending(false);
    inputRef.current?.focus();
  }

  function close() {
    setOpen(false);
    launcherRef.current?.focus();
  }

  // Панель ведёт себя как диалог: Tab не уходит на страницу под ней.
  function onPanelKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.key !== "Tab") return;
    const focusable = event.currentTarget.querySelectorAll<HTMLElement>(
      'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), a[href]'
    );
    if (focusable.length === 0) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  if (hidden) return null;

  return (
    <>
      <button
        ref={launcherRef}
        type="button"
        data-testid="assistant-launcher"
        onClick={() => (open ? close() : setOpen(true))}
        aria-expanded={open}
        aria-controls="assistant-panel"
        aria-label={open ? "Закрыть помощника" : "Открыть помощника UMELO"}
        className="fixed bottom-20 right-4 z-40 inline-flex h-12 items-center gap-2 rounded-full bg-night px-4 text-sm font-bold text-white shadow-pop transition hover:-translate-y-0.5 hover:bg-night-soft lg:bottom-6 lg:right-6 lg:h-14 lg:px-5"
      >
        {open ? <X size={18} /> : <Sparkles size={18} className="text-accent" />}
        <span className="hidden lg:inline">{open ? "Закрыть" : "Помощник"}</span>
      </button>

      {open && (
        <section
          id="assistant-panel"
          role="dialog"
          aria-label="Помощник UMELO"
          aria-modal={false}
          data-status={sending ? "sending" : "idle"}
          onKeyDown={onPanelKeyDown}
          className="fixed inset-x-3 bottom-36 z-40 flex max-h-[65vh] flex-col overflow-hidden rounded-2xl border border-line bg-paper shadow-pop lg:inset-x-auto lg:bottom-24 lg:right-6 lg:max-h-[560px] lg:w-[380px]"
        >
          <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-accent-ink">Помощник</p>
              <h2 className="font-display text-base font-extrabold text-ink">Спросите про заказ</h2>
            </div>
            <div className="flex items-center gap-1">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={reset}
                  aria-label="Начать заново"
                  className="flex h-9 w-9 items-center justify-center rounded-full text-ink-faint transition hover:bg-surface hover:text-ink"
                >
                  <RotateCcw size={16} />
                </button>
              )}
              <button
                type="button"
                onClick={close}
                aria-label="Свернуть"
                className="flex h-9 w-9 items-center justify-center rounded-full text-ink-faint transition hover:bg-surface hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>
          </header>

          <div
            ref={listRef}
            className="flex-1 space-y-3 overflow-y-auto px-4 py-4"
            data-testid="assistant-log"
            role="log"
            aria-label="Переписка с помощником"
            aria-live="polite"
            aria-relevant="additions"
            aria-busy={sending}
          >
            {messages.length === 0 && !notConfigured && (
              <div className="space-y-3">
                <p className="text-sm leading-relaxed text-ink-soft">
                  Помогу описать задачу, разложить работу на этапы и подсказать, в каком разделе что искать.
                </p>
                <div className="flex flex-wrap gap-2">
                  {SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => void send(suggestion)}
                      className="rounded-full border border-line bg-surface px-3 py-1.5 text-left text-xs font-semibold text-ink-soft transition hover:border-accent hover:text-ink"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((message) => (
              <div
                key={message.id}
                className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <p
                  className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                    message.role === "user"
                      ? "rounded-br-md bg-accent text-ink"
                      : "rounded-bl-md bg-surface text-ink-soft"
                  }`}
                >
                  {message.content || (
                    <span className="inline-flex items-center gap-2 text-ink-faint">
                      <Loader2 size={14} className="animate-spin" /> печатает…
                    </span>
                  )}
                </p>
              </div>
            ))}

            {notConfigured && (
              <div className="rounded-xl border border-line bg-surface px-3.5 py-3 text-sm text-ink-soft">
                <p className="font-bold text-ink">Помощник не подключён</p>
                <p className="mt-1 leading-relaxed">
                  Добавьте ключ провайдера в переменные окружения:{" "}
                  <code className="rounded bg-paper px-1 py-0.5 text-xs">AI_API_KEY</code>. Адрес и
                  модель — <code className="rounded bg-paper px-1 py-0.5 text-xs">AI_BASE_URL</code> и{" "}
                  <code className="rounded bg-paper px-1 py-0.5 text-xs">AI_MODEL</code>. Инструкция — в{" "}
                  <code className="rounded bg-paper px-1 py-0.5 text-xs">deploy/README.md</code>.
                </p>
              </div>
            )}

            {error && (
              <p role="status" className="rounded-xl bg-danger-soft px-3 py-2 text-xs text-danger">
                {error}
              </p>
            )}
          </div>

          <form
            onSubmit={(event) => {
              event.preventDefault();
              void send(input);
            }}
            className="flex items-end gap-2 border-t border-line px-3 py-3"
          >
            <textarea
              ref={inputRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void send(input);
                }
              }}
              rows={1}
              maxLength={INPUT_MAX_CHARS}
              enterKeyHint="send"
              autoComplete="off"
              placeholder="Опишите задачу…"
              aria-label="Сообщение помощнику"
              data-testid="assistant-input"
              className="max-h-28 min-h-11 flex-1 resize-none rounded-xl border border-line bg-surface px-3 py-2.5 text-sm text-ink outline-none placeholder:text-ink-faint focus:border-accent"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              aria-label="Отправить"
              data-testid="assistant-send"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent text-ink transition hover:bg-accent-dark disabled:cursor-not-allowed disabled:opacity-40"
            >
              {sending ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
            </button>
          </form>
        </section>
      )}
    </>
  );
}
