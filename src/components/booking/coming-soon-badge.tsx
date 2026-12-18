import { Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

/** "Coming soon" pill for courts and sports that can't be booked yet (orange accent on light, readable on photos). */
export function ComingSoonBadge({ size = "md", className }: { size?: "sm" | "md"; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full bg-sun font-bold tracking-[0.08em] whitespace-nowrap text-white uppercase shadow-[0_6px_16px_-8px_rgb(226_104_12/0.9)]",
        size === "sm" ? "px-2 py-0.5 text-[0.6rem]" : "px-3 py-1 text-[0.68rem]",
        className,
      )}
    >
      <Sparkles aria-hidden className={size === "sm" ? "size-3" : "size-3.5"} />
      Coming soon
    </span>
  );
}
