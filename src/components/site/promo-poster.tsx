"use client";

import { ArrowRight, X } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import poster from "@/assets/promo/website-launch-offer.webp";

/**
 * The marketing poster shown once, as a popup, when someone first lands on the website. The
 * poster is the academy's own artwork, shown whole (never cropped or redrawn).
 *
 * Dismissal is remembered in the browser (localStorage, or sessionStorage when that's blocked)
 * against the poster's version: Next.js names the built file after a hash of its contents, so
 * replacing src/assets/promo/website-launch-offer.webp with a new poster shows the new one to
 * everyone once more. The layout keeps this mounted across in-site navigation, so it never
 * re-opens on internal pages. Booking and payment pages are left alone.
 */
const STORAGE_KEY = "ots-poster-dismissed";
const VERSION = poster.src;
const SKIP = [/^\/booking\//];

function readDismissed(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? window.sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function rememberDismissed() {
  try {
    window.localStorage.setItem(STORAGE_KEY, VERSION);
  } catch {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, VERSION);
    } catch {
      /* storage unavailable: it stays closed for this page view */
    }
  }
}

export function PromoPoster() {
  const pathname = usePathname();
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  // The page the visit started on: the layout stays mounted across in-site navigation, so this
  // decision is made once per visit, never again on internal pages.
  const landing = useRef(pathname);

  useEffect(() => {
    if (SKIP.some((r) => r.test(landing.current))) return;
    if (readDismissed() === VERSION) return;
    const t = setTimeout(() => setOpen(true), 400);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  const close = () => {
    rememberDismissed();
    setOpen(false);
  };

  if (!open) return null;
  return (
    <dialog
      ref={ref}
      aria-labelledby="promo-poster-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
      className="m-auto w-[min(64rem,calc(100vw-1.5rem))] max-w-none overflow-visible bg-transparent p-0 backdrop:bg-black/75 backdrop:backdrop-blur-[2px] open:animate-rise"
      data-testid="promo-poster"
    >
      <h2 id="promo-poster-title" className="sr-only">
        Website launch offer
      </h2>
      <div className="relative mx-auto w-fit max-w-full">
        <button
          type="button"
          onClick={close}
          aria-label="Close offer poster"
          className="absolute -top-3 -right-3 z-10 grid size-11 place-items-center rounded-full bg-white text-ink shadow-[0_6px_20px_rgb(0_0_0/0.35)] ring-2 ring-ink/10 transition-transform hover:scale-105 sm:-top-4 sm:-right-4"
          autoFocus
        >
          <X aria-hidden className="size-5" strokeWidth={2.5} />
        </button>
        <Link href="/#book" onClick={close} className="block overflow-hidden rounded-[var(--radius-card)] shadow-[0_24px_60px_-12px_rgb(0_0_0/0.6)]" aria-label="Website launch offer: 50% off from the 2nd hour onward, valid only when booked on the website. Book a court.">
          <Image
            src={poster}
            alt="On The Sol Sports Academy website launch offer: 50% off from the 2nd hour onward. Play more, save more. Valid only if booked from the website."
            priority
            quality={80}
            sizes="(min-width: 1040px) 64rem, 100vw"
            placeholder="blur"
            className="block h-auto max-h-[calc(100dvh-8rem)] w-auto max-w-full"
          />
        </Link>
      </div>
      <div>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-3">
          <Link href="/#book" onClick={close} className="inline-flex h-11 items-center gap-2 rounded-full bg-sun px-6 text-sm font-bold text-white shadow-[0_6px_18px_-8px_rgb(226_104_12/0.7)] hover:bg-sun-hover">
            Book a Court <ArrowRight aria-hidden className="size-4" />
          </Link>
          <button type="button" onClick={close} className="inline-flex h-11 items-center rounded-full px-5 text-sm font-semibold text-white/90 underline-offset-4 hover:text-white hover:underline">
            Continue to website
          </button>
        </div>
      </div>
    </dialog>
  );
}
