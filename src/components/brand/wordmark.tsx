import Image from "next/image";
import logo from "@/assets/brand/on-the-sol-logo.webp";
import { site } from "@/content/site";
import { cn } from "@/lib/utils";

/**
 * Rendered heights of the logo; the width follows from its shape (2000 × 627, about 3.2 : 1).
 * Override with a height class (e.g. `sm:h-14`) via `imageClassName`.
 */
const SIZES = {
  sm: "h-12",
  md: "h-14",
  lg: "h-20",
  xl: "h-24",
} as const;

/** Largest rendered width per size (px), including the responsive overrides in use, for `sizes`. */
const SIZES_PX = { sm: 180, md: 180, lg: 255, xl: 360 } as const;

/**
 * The academy's logo (the round "Sol To Success!" emblem beside "On The Sol Sports Academy"),
 * used as-is: never redrawn, cropped or stretched. The image already carries the brand name, so
 * no text sits beside it. Its background is white, so on light surfaces (`tone="dark"`) it sits
 * straight on the page; on green surfaces (`tone="light"`, the default) it sits on a white
 * rounded tile, like a badge.
 */
export function Wordmark({
  className,
  tone = "light",
  size = "md",
  eager = false,
  imageClassName,
}: {
  className?: string;
  /** Extra classes for the image, e.g. a responsive size override. */
  imageClassName?: string;
  /** `light` = placed on a dark (green) surface; `dark` = placed on a light surface. */
  tone?: "light" | "dark";
  size?: keyof typeof SIZES;
  eager?: boolean;
}) {
  const px = SIZES_PX[size];
  return (
    <span className={cn("inline-flex shrink-0", tone === "light" && "rounded-2xl bg-white p-1 shadow-[0_6px_18px_-10px_rgb(0_0_0/0.5)]", className)}>
      <Image
        src={logo}
        alt={site.name}
        sizes={`${px}px`}
        quality={80}
        loading={eager ? "eager" : undefined}
        fetchPriority={eager ? "high" : undefined}
        className={cn("w-auto object-contain", SIZES[size], tone === "light" && "rounded-xl", imageClassName)}
      />
    </span>
  );
}
