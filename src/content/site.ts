/**
 * Facility details shown on the website, in emails, on Razorpay Checkout and in calendar files.
 *
 * Phone numbers, email, social links, address and opening hours are the academy's own. Values
 * in [square brackets] are still placeholders (the registered business name): replace them with
 * the real information. Until then they are shown as-is (and never turned into links) so they
 * are easy to spot.
 *
 * Prices are not here: each court's rate card (1 h, 2 h, monthly plans) lives in the database
 * and is managed from /admin/courts. Online booking hours are a booking setting (also in
 * /admin/courts); `openingHours` below is the facility's published opening-hours text.
 */

export const site = {
  name: "On The Sol Sports Academy",
  /** The brand name as written on the logo (also used in short labels). */
  brand: { primary: "On The Sol" },
  /** The motto on the academy's logo. */
  motto: "Sol To Success!",
  /** Shown under the wordmark and in page titles. */
  descriptor: "Badminton · Pickleball · Basketball · Table Tennis",
  description:
    "Badminton, pickleball, basketball and table tennis rentals at On The Sol Sports Academy. Book a court online from 6 AM to midnight with live availability and secure Razorpay checkout — by the hour or for 1, 3, 6 or 12 months.",
  url: (
    process.env.NEXT_PUBLIC_SITE_URL ||
    (process.env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000")
  ).replace(/\/+$/, ""),
  /** Registered business name used in the legal pages. */
  legalName: "[Registered business name]",
  contact: {
    /** Both numbers are shown and dialable; the first is the primary one (structured data, enquiry links). */
    phones: ["+91 70218 35019", "+91 80076 55554"],
    phone: "+91 70218 35019",
    /** WhatsApp number for enquiries (the "Enquire on WhatsApp" coaching button). */
    whatsapp: "+91 80076 55554",
    email: "onthesol74@gmail.com",
    addressLines: ["Ram Wadi, behind Bharat Petrol Pump", "Patel Pada, Dahanu, Maharashtra 401602"],
    /** Google Maps search text for the "Get directions" link; leave as a placeholder to hide it. */
    mapQuery: "Ram Wadi, behind Bharat Petrol Pump, Patel Pada, Dahanu, Maharashtra 401602, India",
  },
  /** Official social media pages (opened in a new tab). */
  social: {
    instagram: "https://www.instagram.com/onthesol_sportsacademy?hvrq=MW13cmkyeW54eWpkOQ==",
    facebook: "https://www.facebook.com/share/1FgzMoKBxt/",
  },
  /**
   * The facility's opening hours. (The online booking window is separate: a booking setting,
   * 6 AM – 12 AM (midnight) by default, shown on the site as "online booking hours" — set it in
   * /admin/courts to match.) `days` uses schema.org day names for the structured data.
   */
  openingHours: [
    // Open 6 AM to 12 midnight every day ("23:59" is schema.org's way of saying until midnight).
    { label: "Monday – Sunday", days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"], opens: "06:00", closes: "23:59", text: "6:00 AM – 12:00 AM (midnight)" },
  ],
} as const;

/** True for a value that still holds its [placeholder] text. */
export function isPlaceholder(value: string | null | undefined): boolean {
  return !value || /^\[.*\]$/.test(value.trim());
}

export function telHref(phone: string) {
  return isPlaceholder(phone) ? null : `tel:${phone.replace(/[^\d+]/g, "")}`;
}

/** wa.me link that opens a WhatsApp chat with `phone`, the message box pre-filled with `text`. */
export function whatsappHref(phone: string, text?: string) {
  if (isPlaceholder(phone)) return null;
  const number = phone.replace(/\D/g, "");
  return text ? `https://wa.me/${number}?text=${encodeURIComponent(text)}` : `https://wa.me/${number}`;
}

export function mailHref(email: string, subject?: string) {
  if (isPlaceholder(email)) return null;
  return subject ? `mailto:${email}?subject=${encodeURIComponent(subject)}` : `mailto:${email}`;
}

export function mapHref(query: string) {
  return isPlaceholder(query) ? null : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}
