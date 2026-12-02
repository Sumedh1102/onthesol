import Link from "next/link";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const base =
  "inline-flex items-center justify-center gap-2 rounded-[var(--radius-control)] font-semibold whitespace-nowrap transition-[background-color,color,border-color,transform,box-shadow] duration-200 ease-out active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45";

const variants = {
  /** Sun orange with white text — the one primary action per view (works on any surface). */
  primary: "bg-sun text-white shadow-[0_6px_18px_-8px_rgb(226_104_12/0.7)] hover:bg-sun-hover hover:-translate-y-px",
  /** White on green surfaces; turns orange on hover. */
  light: "bg-white text-ink hover:bg-neon hover:text-ink",
  /** Outline for green surfaces. */
  ghostLight: "border border-white/40 text-white hover:border-white hover:bg-white/10",
  /** Forest green, for light surfaces. */
  dark: "bg-ink text-white hover:bg-ink-4",
  /** Outline for light surfaces. */
  outline: "border border-line-strong bg-white text-ink hover:border-ink",
  ghost: "text-ink hover:bg-paper-2",
  danger: "bg-[#b4372a] text-white hover:bg-[#9a2f24]",
} as const;

const sizes = {
  sm: "h-9 px-4 text-sm",
  md: "h-11 px-5 text-sm",
  lg: "h-13 px-7 text-[0.95rem]",
} as const;

export type ButtonVariant = keyof typeof variants;
type Common = { variant?: ButtonVariant; size?: keyof typeof sizes };

export function buttonClass({ variant = "primary", size = "md" }: Common = {}, className?: string) {
  return cn(base, variants[variant], sizes[size], className);
}

export function Button({ variant, size, className, type = "button", ...props }: Common & ComponentProps<"button">) {
  return <button type={type} className={buttonClass({ variant, size }, className)} {...props} />;
}

export function ButtonLink({ variant, size, className, ...props }: Common & ComponentProps<typeof Link>) {
  return <Link className={buttonClass({ variant, size }, className)} {...props} />;
}

export function Spinner({ className }: { className?: string }) {
  return <span aria-hidden className={cn("inline-block size-4 animate-spin-slow rounded-full border-2 border-current border-r-transparent", className)} />;
}
