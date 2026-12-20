import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Section title block. Centred (eyebrow, heading, orange rule, intro) like the reference
 * layout, or left-aligned with the intro beside it on wide screens. `tone="dark"` for green
 * sections.
 */
export function SectionHeading({
  id,
  eyebrow,
  title,
  intro,
  className,
  align = "center",
  tone = "light",
  as: Heading = "h2",
}: {
  id: string;
  eyebrow: string;
  title: ReactNode;
  intro?: ReactNode;
  className?: string;
  align?: "center" | "left";
  tone?: "light" | "dark";
  /** The heading element (h1 when the section is the page's main content). */
  as?: "h1" | "h2";
}) {
  const dark = tone === "dark";
  if (align === "center") {
    return (
      <div className={cn("mx-auto max-w-3xl text-center", className)}>
        <p className={cn("eyebrow", dark ? "text-neon" : "text-neon-ink")}>{eyebrow}</p>
        <Heading id={id} className={cn("display mt-3 text-[clamp(2rem,4.6vw,3.25rem)]", dark ? "text-white" : "text-ink")}>
          {title}
        </Heading>
        <span aria-hidden className="accent-rule mx-auto mt-5" />
        {intro ? <p className={cn("mx-auto mt-5 max-w-2xl text-base leading-relaxed sm:text-lg", dark ? "text-ink-muted" : "text-muted")}>{intro}</p> : null}
      </div>
    );
  }
  return (
    <div className={cn("flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between lg:gap-10", className)}>
      <div>
        <p className={cn("eyebrow", dark ? "text-neon" : "text-neon-ink")}>{eyebrow}</p>
        <Heading id={id} className={cn("display mt-3 text-[clamp(2rem,4.6vw,3.25rem)]", dark ? "text-white" : "text-ink")}>
          {title}
        </Heading>
        <span aria-hidden className="accent-rule mt-5" />
      </div>
      {intro ? <p className={cn("max-w-md text-base leading-relaxed lg:text-right", dark ? "text-ink-muted" : "text-muted")}>{intro}</p> : null}
    </div>
  );
}
