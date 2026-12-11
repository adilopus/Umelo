"use client";

import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { usePathname } from "next/navigation";
import { Check, ClipboardList, Copy, Loader2, RotateCcw, Send, Sparkles, X } from "lucide-react";
import { useAppStore } from "@/lib/store";
import { formatBudget, formatDeadline, formatNumber } from "@/lib/format";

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
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const launcherRef = useRef<HTMLButtonElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const restoredRef = useRef(false);
  const copyTimer = useRef<number | null>(null);

  // В чате кнопка перекрывает поле ввода, а в «Моих заказах» — плавающую
  // кнопку нового заказа. Там помощник не показываем: он не должен мешать
  // главному действию экрана.
  const hidden = pathname.startsWith("/chats/") || pathname === "/my-orders";

  // На карточке заказа помощник может опереться на её данные. Берём заказ из
  // того же хранилища, что и страница, — отдельного запроса не нужно.
  const orderId = /^\/orders\/([^/]+)$/.exec(pathname)?.[1] ?? null;
  const order = useAppStore((state) =>
    orderId ? state.orders.find((item) => item.id === orderId) : undefined
  );

  // Черновик строится из реальных полей заказа и только подставляется в поле
  // ввода: человек сам решает, что отправить. Описание обрезаем — остальное
  // всё равно не поместится в лимит сообщения.
  const orderDraft = order
    ? [
        `Помоги доработать заказ «${order.serviceName}».`,
        `Адрес: ${order.address}.`,
        `Категория: ${order.category} — ${order.subcategory}.`,
        `Площадь: ${formatNumber(order.areaSqm)} м².`,
        `Бюджет: ${formatBudget(order.budgetMin, order.budgetMax)}.`,
        `Срок: ${formatDeadline(order.deadlineDays)}.`,
        order.description
          ? `Описание: ${order.description.slice(0, 600)}${order.description.length > 600 ? "…" : ""}`
          : "",
        "Подскажи, что стоит уточнить и как переписать описание, чтобы исполнители откликались.",
      ]
        .filter(Boolean)
        .join("\n")
    : null;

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

  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    },
    []
  );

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

  // Копирование с запасным путём: на http (без secure context) Clipboard API
  // может быть недоступен, тогда копируем через скрытое поле.
  async function copyMessage(message: Message) {
    const text = message.content;
    if (!text) return;

    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      try {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        copied = document.execCommand("copy");
        area.remove();
      } catch {
        copied = false;
      }
    }

    if (!copied) {
      setError("Не удалось скопировать. Выделите текст вручную.");
      return;
    }

    setCopiedId(message.id);
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopiedId(null), 1800);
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
        className="fixed bottom-20 right-4 z-40 inline-flex h-12 items-center gap-2 rounded-full bg-night px-4 text-sm font-bold text-white shadow-pop transition hover:-translate-y-0.5 hover:bg-night-soft md:bottom-6 md:right-6 md:h-14 md:px-5"
      >
        {open ? <X size={18} /> : <Sparkles size={18} className="text-accent" />}
        <span className="hidden md:inline">{open ? "Закрыть" : "Помощник"}</span>
      </button>

      {open && (
        <section
          id="assistant-panel"
          role="dialog"
          aria-label="Помощник UMELO"
          aria-modal={false}
          data-status={sending ? "sending" : "idle"}
          onKeyDown={onPanelKeyDown}
          className="fixed inset-x-3 bottom-36 z-40 flex max-h-[65vh] flex-col overflow-hidden rounded-2xl border border-line bg-paper shadow-pop md:inset-x-auto md:bottom-24 md:right-6 md:max-h-[560px] md:w-[380px]"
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
                {orderDraft && (
                  <button
                    type="button"
                    data-testid="assistant-order-context"
                    onClick={() => {
                      setInput(orderDraft);
                      setError(null);
                      inputRef.current?.focus();
                    }}
                    className="inline-flex items-center gap-2 rounded-full border border-accent bg-surface px-3 py-2 text-left text-xs font-bold text-ink transition hover:border-accent-dark hover:bg-accent hover:text-ink"
                  >
                    <ClipboardList size={14} /> Помочь с этим заказом
                  </button>
                )}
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

            {messages.map((message) => {
              const isUser = message.role === "user";
              return (
                <div key={message.id} className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`group flex max-w-[85%] flex-col ${isUser ? "items-end" : "items-start"}`}
                  >
                    <p
                      className={`whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                        isUser ? "rounded-br-md bg-accent text-ink" : "rounded-bl-md bg-surface text-ink-soft"
                      }`}
                    >
                      {message.content || (
                        <span className="inline-flex items-center gap-2 text-ink-faint">
                          <Loader2 size={14} className="animate-spin" /> печатает…
                        </span>
                      )}
                    </p>
                    {!isUser && message.content && (
                      <button
                        type="button"
                        data-testid="assistant-copy"
                        onClick={() => void copyMessage(message)}
                        aria-label={copiedId === message.id ? "Скопировано" : "Скопировать ответ"}
                        className="mt-1 inline-flex min-h-[28px] items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-ink-faint transition hover:bg-surface hover:text-ink focus-visible:bg-surface focus-visible:text-ink md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
                      >
                        {copiedId === message.id ? (
                          <>
                            <Check size={12} /> Скопировано
                          </>
                        ) : (
                          <>
                            <Copy size={12} /> Скопировать
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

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
