import Image from "next/image";
import logo from "@/assets/brand/on-the-sol-logo.jpg";
import { site } from "@/content/site";
import { cn } from "@/lib/utils";

/** Rendered heights (px) of the logo; it is square, so the width is the same. */
const SIZES = {
  sm: "size-12",
  md: "size-14",
  lg: "size-24",
  xl: "size-28",
} as const;

/** Largest rendered width per size (px), including responsive overrides, for `sizes`. */
const SIZES_PX = { sm: 64, md: 56, lg: 96, xl: 128 } as const;

/**
 * The academy's original logo ("On The Sol" over the players and "Sol To Success!"), used
 * as-is: never redrawn, cropped or stretched. The image already carries the brand name, so no
 * text sits beside it. Its background is white, so on light surfaces (`tone="dark"`) it sits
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
        className={cn("object-contain", SIZES[size], tone === "light" && "rounded-xl", imageClassName)}
      />
    </span>
  );
}
