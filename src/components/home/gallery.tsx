"use client";

import { ChevronLeft, ChevronRight, Expand, X } from "lucide-react";
import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { site } from "@/content/site";
import { mediaAlt } from "@/lib/media";
import { cn } from "@/lib/utils";

export type GalleryItem = {
  id: string;
  kind: "IMAGE" | "VIDEO";
  url: string;
  contentType: string;
  width: number | null;
  height: number | null;
  caption: string | null;
  altText: string | null;
};

/** Vercel Blob's public hosts are optimised by next/image (next.config.ts remotePatterns); anything else is shown as is. */
function optimizable(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname.endsWith(".public.blob.vercel-storage.com");
  } catch {
    return false;
  }
}

const SIZES = "(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw";

/** A video that only starts fetching (its first frame) once it is near the viewport. */
function LazyVideo({ item }: { item: GalleryItem }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!("IntersectionObserver" in window)) {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: "300px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <video
      ref={ref}
      controls
      playsInline
      preload={near ? "metadata" : "none"}
      src={near ? `${item.url}#t=0.1` : undefined}
      aria-label={mediaAlt(item, site.name)}
      className="block size-full bg-ink object-cover"
      style={item.width && item.height ? { aspectRatio: `${item.width} / ${item.height}` } : { aspectRatio: "16 / 9" }}
      data-testid="gallery-video"
    />
  );
}

function Photo({ item, onOpen }: { item: GalleryItem; onOpen: () => void }) {
  const alt = mediaAlt(item, site.name);
  const sized = item.width && item.height;
  return (
    <button type="button" onClick={onOpen} className="group relative block w-full overflow-hidden bg-paper text-left" aria-label={`Open photo: ${alt}`} data-testid="gallery-photo">
      {sized ? (
        <Image
          src={item.url}
          alt={alt}
          width={item.width!}
          height={item.height!}
          sizes={SIZES}
          quality={75}
          loading="lazy"
          unoptimized={!optimizable(item.url)}
          className="block h-auto w-full transition-transform duration-500 group-hover:scale-[1.03]"
        />
      ) : (
        <span className="relative block aspect-[4/3]">
          <Image src={item.url} alt={alt} fill sizes={SIZES} quality={75} loading="lazy" unoptimized={!optimizable(item.url)} className="object-cover transition-transform duration-500 group-hover:scale-[1.03]" />
        </span>
      )}
      <span aria-hidden className="absolute top-3 right-3 grid size-9 place-items-center rounded-full bg-white/90 text-ink opacity-0 shadow transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
        <Expand className="size-4" />
      </span>
    </button>
  );
}

/** Full-screen photo viewer: arrows / swipe-free buttons to move, Escape to close. */
function Lightbox({ photos, index, onIndex, onClose }: { photos: GalleryItem[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const item = photos[index]!;
  const go = useCallback((d: number) => onIndex((index + d + photos.length) % photos.length), [index, onIndex, photos.length]);
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") go(1);
      if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go]);
  const alt = mediaAlt(item, site.name);
  return (
    <dialog
      ref={ref}
      aria-label={`Photo ${index + 1} of ${photos.length}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className="m-0 h-dvh max-h-none w-screen max-w-none bg-black/92 p-0 text-white backdrop:bg-black/80 open:flex open:flex-col"
    >
      <div className="flex items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <p className="tabular text-sm text-white/70">
          {index + 1} / {photos.length}
        </p>
        <button type="button" onClick={onClose} aria-label="Close photo" className="grid size-11 place-items-center rounded-full bg-white/10 hover:bg-white/20" autoFocus>
          <X aria-hidden className="size-5" />
        </button>
      </div>
      <div className="relative min-h-0 flex-1" onClick={(e) => e.target === e.currentTarget && onClose()}>
        <Image key={item.id} src={item.url} alt={alt} fill sizes="100vw" quality={80} unoptimized={!optimizable(item.url)} className="object-contain" />
        {photos.length > 1 ? (
          <>
            <button type="button" onClick={() => go(-1)} aria-label="Previous photo" className="absolute top-1/2 left-2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 hover:bg-white/25 sm:left-5">
              <ChevronLeft aria-hidden className="size-6" />
            </button>
            <button type="button" onClick={() => go(1)} aria-label="Next photo" className="absolute top-1/2 right-2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 hover:bg-white/25 sm:right-5">
              <ChevronRight aria-hidden className="size-6" />
            </button>
          </>
        ) : null}
      </div>
      <p className="min-h-12 px-4 py-3 text-center text-sm text-white/85 sm:px-6">{item.caption ?? ""}</p>
    </dialog>
  );
}

/** Masonry grid of the published photos and videos (each keeps its own proportions). */
export function GalleryGrid({ items }: { items: GalleryItem[] }) {
  const photos = items.filter((i) => i.kind === "IMAGE");
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      <ul className="columns-1 gap-4 sm:columns-2 lg:columns-3" data-testid="gallery-grid">
        {items.map((item) => (
          <li key={item.id} className="mb-4 break-inside-avoid">
            <figure className={cn("overflow-hidden rounded-[var(--radius-card)] bg-white shadow-[var(--shadow-card)]")}>
              {item.kind === "VIDEO" ? <LazyVideo item={item} /> : <Photo item={item} onOpen={() => setOpen(photos.findIndex((p) => p.id === item.id))} />}
              {item.caption ? <figcaption className="px-4 py-3 text-sm leading-snug text-muted">{item.caption}</figcaption> : null}
            </figure>
          </li>
        ))}
      </ul>
      {open !== null && photos[open] ? <Lightbox photos={photos} index={open} onIndex={setOpen} onClose={() => setOpen(null)} /> : null}
    </>
  );
}
