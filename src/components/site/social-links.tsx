import { site } from "@/content/site";
import { cn } from "@/lib/utils";

/** Brand glyphs (lucide-react ships no brand icons). */
function InstagramIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4.2" />
      <circle cx="17.4" cy="6.6" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

function FacebookIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className} fill="currentColor">
      <path d="M13.5 21.5v-7.8h2.6l.4-3.1h-3V8.7c0-.9.3-1.5 1.5-1.5h1.6V4.4c-.3 0-1.2-.1-2.3-.1-2.3 0-3.9 1.4-3.9 4v2.3H7.8v3.1h2.6v7.8h3.1Z" />
    </svg>
  );
}

export const SOCIAL_LINKS = [
  { key: "instagram", label: "Instagram", href: site.social.instagram, Icon: InstagramIcon },
  { key: "facebook", label: "Facebook", href: site.social.facebook, Icon: FacebookIcon },
] as const;

/**
 * Instagram and Facebook buttons. External pages open in a new tab with rel="noopener
 * noreferrer" (no access to this window, no referrer). `tone` matches the surface: "light" on
 * green (footer), "dark" on cream/white.
 */
export function SocialLinks({ tone = "dark", withLabels = false, className }: { tone?: "light" | "dark"; withLabels?: boolean; className?: string }) {
  return (
    <ul className={cn("flex flex-wrap items-center gap-2.5", className)} aria-label="Social media">
      {SOCIAL_LINKS.map(({ key, label, href, Icon }) => (
        <li key={key}>
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${site.brand.primary} on ${label} (opens in a new tab)`}
            className={cn(
              "inline-flex h-10 items-center gap-2 rounded-full border text-sm font-semibold transition-colors",
              withLabels ? "px-4" : "w-10 justify-center",
              tone === "light" ? "border-white/25 text-white hover:border-neon hover:bg-neon hover:text-ink" : "border-line-strong bg-white text-ink hover:border-sun hover:bg-sun hover:text-white",
            )}
          >
            <Icon className="size-[1.15rem] shrink-0" />
            {withLabels ? label : null}
          </a>
        </li>
      ))}
    </ul>
  );
}
