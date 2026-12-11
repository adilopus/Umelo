"use client";

import { useEffect, useState } from "react";
import { ArrowUp } from "lucide-react";

/**
 * Кнопка «Наверх» для длинных страниц.
 *
 * Появляется после 700 px прокрутки и стоит слева, чтобы не спорить с
 * помощником (он справа) и плавающей кнопкой нового заказа. По клику плавно
 * возвращает к началу и убирается сама.
 */
export function ScrollTopButton() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > 700);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  if (!visible) return null;

  return (
    <button
      type="button"
      aria-label="Наверх"
      data-testid="scroll-top"
      onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      className="fixed bottom-20 left-4 z-30 flex h-11 w-11 items-center justify-center rounded-full border border-line bg-paper/95 text-ink-soft shadow-pop backdrop-blur transition hover:bg-surface hover:text-ink active:scale-95 md:bottom-6 md:left-6"
    >
      <ArrowUp size={18} />
    </button>
  );
}
