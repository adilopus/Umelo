import Link from "next/link";

import { legalDocs } from "@/lib/legalDocs";

/**
 * Копирайт-бар внизу всех страниц.
 *
 * Ссылок ровно столько, сколько документов в `legalDocs`: добавили документ в
 * данные — он сам появился в подвале. Отдельной страницы «footer» нет, бар
 * подключён один раз в корневом layout, поэтому не нужно дублировать его в
 * каждом разделе.
 */
export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-line bg-surface">
      <div className="mx-auto flex w-full max-w-shell flex-col gap-3 px-4 py-6 sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:px-6">
        <p className="text-xs text-ink-faint lg:text-sm">© 2026 UMELO</p>

        <nav aria-label="Документы" className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {legalDocs.map((doc) => (
            <Link
              key={doc.slug}
              href={`/documents/${doc.slug}`}
              className="inline-flex items-center py-1.5 text-xs text-ink-soft underline-offset-4 transition hover:text-ink hover:underline lg:text-sm"
            >
              {doc.navTitle}
            </Link>
          ))}
        </nav>
      </div>
    </footer>
  );
}
