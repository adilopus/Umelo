"use client";

import { useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";

/**
 * useState, который переживает перезагрузку вкладки.
 *
 * sessionStorage выбран намеренно: настройки экрана не должны переезжать в
 * новую вкладку и не должны копиться на устройстве, как в localStorage.
 *
 * Значение восстанавливается после монтирования, а не в useState: серверный
 * HTML всегда содержит начальное значение, иначе React ругался бы на
 * расхождение разметки. До восстановления запись не сохраняется, чтобы не
 * затереть сохранённое начальным значением.
 *
 * `validate` обязателен: в хранилище может лежать значение прошлой версии.
 * Передавайте стабильную функцию уровня модуля.
 */
export function useSessionState<T>(
  key: string,
  initial: T,
  validate: (value: unknown) => value is T
): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(initial);
  const restored = useRef(false);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(key);
      if (raw !== null) {
        const parsed: unknown = JSON.parse(raw);
        if (validate(parsed)) setValue(parsed);
      }
    } catch {
      // Приватный режим или битые данные — остаёмся на начальном значении.
    } finally {
      restored.current = true;
    }
  }, [key, validate]);

  useEffect(() => {
    if (!restored.current) return;
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Нет доступа к хранилищу — настройка просто не переживёт перезагрузку.
    }
  }, [key, value]);

  return [value, setValue];
}

export function isString(value: unknown): value is string {
  return typeof value === "string";
}

export function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}
