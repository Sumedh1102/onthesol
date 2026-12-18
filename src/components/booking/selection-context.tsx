"use client";

import { createContext, useCallback, useContext, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import Link from "next/link";
import { sportBookingPath } from "@/lib/booking/links";
import { cn } from "@/lib/utils";

/** What a "Book" button elsewhere on the page asked the booking wizard to select. */
export type BookingRequest = { kind: "court" | "sport" | "type"; slug: string; nonce: number };
export type BookingType = "hourly" | "monthly";
type Ctx = { request: BookingRequest | null; bookCourt: (slug: string) => void; bookSport: (slug: string) => void; bookType: (type: BookingType) => void };

const SelectionContext = createContext<Ctx>({ request: null, bookCourt: () => {}, bookSport: () => {}, bookType: () => {} });

function scrollToBooking() {
  const target = document.getElementById("book");
  if (!target) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
}

/**
 * Lets links on the home page hand a booking type (or a court or sport) to the booking wizard on
 * the same page: the wizard pre-selects it, and the page scrolls to the wizard. The URL keeps
 * the choice, so a reload or a shared link opens the same selection. (Sport and court links go
 * to the sport's own booking page instead: see BookLink.)
 */
export function BookingSelectionProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<BookingRequest | null>(null);
  const select = useCallback((kind: BookingRequest["kind"], slug: string) => {
    setRequest((prev) => ({ kind, slug, nonce: (prev?.nonce ?? 0) + 1 }));
    scrollToBooking();
    const url = new URL(window.location.href);
    if (kind !== "type") url.searchParams.delete(kind === "court" ? "sport" : "court");
    url.searchParams.set(kind, slug);
    url.hash = "book";
    window.history.replaceState(null, "", url);
  }, []);
  const bookCourt = useCallback((slug: string) => select("court", slug), [select]);
  const bookSport = useCallback((slug: string) => select("sport", slug), [select]);
  const bookType = useCallback((type: BookingType) => select("type", type), [select]);
  const value = useMemo(() => ({ request, bookCourt, bookSport, bookType }), [request, bookCourt, bookSport, bookType]);
  return <SelectionContext.Provider value={value}>{children}</SelectionContext.Provider>;
}

export function useBookingSelection() {
  return useContext(SelectionContext);
}

/**
 * A "Book" link. With a sport (and optionally one of its courts or a plan) it goes to that
 * sport's own booking page (/book/badminton?court=…). With only a booking type it opens the
 * home page's booking section on hourly or monthly booking (in place when already there).
 */
export function BookLink({
  sport,
  court,
  type,
  plan,
  className,
  children,
  "aria-label": ariaLabel,
}: {
  sport?: string;
  /** A court of `sport` to pre-select. */
  court?: string;
  /** Open the home booking section on hourly or monthly booking. */
  type?: BookingType;
  /** Pre-select a duration (60/120 minutes) or plan (1/3/6/12 months) on a sport page. */
  plan?: string | number;
  className?: string;
  children: ReactNode;
  "aria-label"?: string;
}) {
  const { bookType } = useBookingSelection();
  if (sport) {
    return (
      <Link href={sportBookingPath(sport, { court, plan })} className={cn(className)} aria-label={ariaLabel}>
        {children}
      </Link>
    );
  }
  const href = type ? `/?type=${type}#book` : "/#book";
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0 || !document.getElementById("book") || window.location.pathname !== "/") return;
    e.preventDefault();
    if (type) bookType(type);
    else scrollToBooking();
  };
  return (
    <a href={href} onClick={onClick} className={cn(className)} aria-label={ariaLabel}>
      {children}
    </a>
  );
}
