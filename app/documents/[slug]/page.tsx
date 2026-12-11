import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { BottomNav } from "@/components/BottomNav";
import { PageHeader } from "@/components/ui/PageHeader";
import { PageShell } from "@/components/ui/PageShell";
import { getLegalDoc, legalDocs } from "@/lib/legalDocs";

/** Страница документа. Текст целиком берётся из `lib/legalDocs`. */
export const dynamicParams = false;

export function generateStaticParams() {
  return legalDocs.map((doc) => ({ slug: doc.slug }));
}

export function generateMetadata({ params }: { params: { slug: string } }): Metadata {
  const doc = getLegalDoc(params.slug);
  if (!doc) return {};
  return { title: `${doc.title} — UMELO`, description: doc.lead };
}

export default function DocumentPage({ params }: { params: { slug: string } }) {
  const doc = getLegalDoc(params.slug);
  if (!doc) notFound();

  const others = legalDocs.filter((item) => item.slug !== doc.slug);

  return (
    <main className="flex flex-1 flex-col">
      <PageShell padBottom="pb-12">
        <PageHeader
          back
          fallbackHref="/documents"
          eyebrow="Документы"
          title={doc.title}
          subtitle={doc.lead}
        />

        <div className="max-w-content">
          <p className="text-xs text-ink-faint">Редакция от {doc.updatedAt}</p>

          {doc.draft && (
            <p className="mt-4 rounded-xl border border-warn/40 bg-warn-soft px-4 py-3 text-sm text-warn">
              Черновик. Текст описывает структуру документа и будет заменён перед публикацией.
            </p>
          )}

          {doc.sections.map((section) => (
            <section key={section.heading} className="mt-8 first:mt-6">
              <h2 className="font-display text-lg font-extrabold text-ink md:text-xl">{section.heading}</h2>

              {section.paragraphs?.map((paragraph) => (
                <p key={paragraph} className="mt-3 text-sm leading-relaxed text-ink-soft md:text-base">
                  {paragraph}
                </p>
              ))}

              {section.list && (
                <ul className="mt-3 space-y-2">
                  {section.list.map((item) => (
                    <li key={item} className="flex gap-3 text-sm leading-relaxed text-ink-soft md:text-base">
                      <span aria-hidden className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}

          {others.length > 0 && (
            <nav aria-label="Другие документы" className="mt-10 border-t border-line pt-5">
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-ink-faint">Другие документы</p>
              <ul className="mt-3 flex flex-wrap gap-2">
                {others.map((item) => (
                  <li key={item.slug}>
                    <Link
                      href={`/documents/${item.slug}`}
                      className="inline-flex rounded-xl border border-line bg-paper px-4 py-2.5 text-sm font-semibold text-ink transition hover:border-accent"
                    >
                      {item.navTitle}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </div>
      </PageShell>

      <BottomNav />
    </main>
  );
}
