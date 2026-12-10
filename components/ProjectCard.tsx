"use client";

import Link from "next/link";
import { Bookmark, Heart, MapPin } from "lucide-react";
import { useAppStore } from "@/lib/store";
import type { FeedProject } from "@/lib/mockProjects";

function SafeImage({ src, alt, className }: { src: string; alt: string; className: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      className={className}
      onError={(e) => {
        e.currentTarget.src = "/icons/logo-mark.png";
      }}
    />
  );
}

/**
 * Карточка проекта для каруселей ленты и каталога. Фиксированная ширина —
 * элемент полосы, а не плитка сетки, поэтому ширину задаёт контейнер ScrollRow.
 *
 * «Сохранить» лежит в сторе, а не в useState карточки: проект показывается
 * сразу в ленте, в каталоге и на своей странице, и локальное состояние
 * каждый раз начиналось с нуля. Кнопка вынесена из <Link> в соседний
 * элемент — вложенная в ссылку кнопка ломает навигацию по тапу.
 */
export function ProjectCard({ project }: { project: FeedProject }) {
  const saved = useAppStore((s) => s.savedProjectIds.includes(project.id));
  const toggleSaved = useAppStore((s) => s.toggleSavedProject);

  return (
    <div className="group relative w-72 shrink-0 snap-start overflow-hidden rounded-2xl border border-line bg-paper transition hover:shadow-card-hover">
      <Link href={`/projects/${project.id}`} className="block">
        <div className="relative aspect-[16/10] overflow-hidden bg-surface">
          <SafeImage
            src={project.coverUrl}
            alt={project.title}
            className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
          />
          <span className="absolute left-3 top-3 rounded-full bg-paper/90 px-2.5 py-1 text-xs font-extrabold text-ink">
            {project.tag}
          </span>
          <span className="absolute bottom-3 left-3 rounded-full bg-ink/80 px-2.5 py-1 text-xs font-semibold text-white">
            {project.photos} фото
          </span>
        </div>
        <div className="p-4">
          <h3 className="line-clamp-2 font-display text-base font-extrabold leading-snug text-ink">
            {project.title}
          </h3>
          <p className="mt-1 truncate text-xs text-ink-soft">
            {project.author} · {project.authorRole}
          </p>
          <div className="mt-3 flex items-center justify-between gap-2 text-xs text-ink-soft">
            <span className="flex items-center gap-1">
              <MapPin size={13} /> {project.location}
            </span>
            <span className="flex items-center gap-1">
              <Heart size={13} /> {project.likes}
            </span>
          </div>
          <p className="mt-2 text-sm font-extrabold text-ink">
            €{project.budget.toLocaleString("ru-RU")}
          </p>
        </div>
      </Link>
      <button
        type="button"
        aria-pressed={saved}
        aria-label={saved ? `Убрать «${project.title}» из сохранённых` : `Сохранить «${project.title}»`}
        onClick={() => toggleSaved(project.id)}
        className={`absolute right-3 top-3 flex h-10 w-10 items-center justify-center rounded-full backdrop-blur transition ${
          saved ? "bg-accent text-night" : "bg-paper/90 text-ink-soft hover:bg-paper"
        }`}
      >
        <Bookmark size={17} fill={saved ? "currentColor" : "none"} />
      </button>
    </div>
  );
}
