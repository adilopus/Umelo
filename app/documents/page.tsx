import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight } from "lucide-react";

import { BottomNav } from "@/components/BottomNav";
import { PageHeader } from "@/components/ui/PageHeader";
import { PageShell } from "@/components/ui/PageShell";
import { legalDocs } from "@/lib/legalDocs";

export const metadata: Metadata = {
  title: "Документы — UMELO",
  description: "Правила площадки, пользовательское соглашение и документация UMELO.",
};

/**
 * Индекс раздела документов. Карточки строятся по `legalDocs`, поэтому новый
 * документ появляется здесь сам — адрес у него `/documents/<slug>`.
 */
export default function DocumentsPage() {
  return (
    <main className="flex flex-1 flex-col">
      <PageShell padBottom="pb-12">
        <PageHeader
          back
          fallbackHref="/feed"
          eyebrow="UMELO"
          title="Документы"
          subtitle="Правила площадки, соглашение и документация."
        />

        <ul className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
          {legalDocs.map((doc) => (
            <li key={doc.slug} className="flex">
              <Link
                href={`/documents/${doc.slug}`}
                className="group flex w-full flex-col rounded-2xl border border-line bg-paper p-5 transition hover:border-accent hover:shadow-card-hover"
              >
                <h2 className="font-display text-lg font-extrabold text-ink">{doc.title}</h2>
                <p className="mt-2 flex-1 text-sm text-ink-soft">{doc.lead}</p>
                <span className="mt-4 inline-flex items-center gap-1 text-sm font-bold text-accent-ink">
                  Читать
                  <ChevronRight size={16} className="transition group-hover:translate-x-0.5" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </PageShell>

      <BottomNav />
    </main>
  );
}
