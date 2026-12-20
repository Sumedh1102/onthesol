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
  },
  /**
   * The academy's Google Maps listing. The owner's share link (https://share.google/pGB2XLiOZlrqqJEJl)
   * resolves to Google's "On The Sol Sports Academy" place (Knowledge Graph id /g/11stvc2rt2,
   * Ram Wadi, behind Bharat Petrol Pump, Dahanu); the coordinates, place URL and embed URL below
   * are Google's own for that place (Google Maps → Share → Embed a map), not estimates.
   */
  location: {
    shareUrl: "https://share.google/pGB2XLiOZlrqqJEJl",
    latitude: 19.9887745,
    longitude: 72.7505549,
    placeUrl:
      "https://www.google.com/maps/place/On+The+Sol+Sports+Academy/@19.9887745,72.7505549,17z/data=!3m1!4b1!4m6!3m5!1s0x3be727bb24c01a17:0xd2474f8ad6255562!8m2!3d19.9887745!4d72.7505549!16s%2Fg%2F11stvc2rt2",
    embedUrl:
      "https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3749.470116670547!2d72.7505549!3d19.988774499999998!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x3be727bb24c01a17%3A0xd2474f8ad6255562!2sOn%20The%20Sol%20Sports%20Academy!5e0!3m2!1sen!2sin!4v1797760940393!5m2!1sen!2sin",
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

/**
 * Google Maps directions to the academy (Maps URLs API): opens the Google Maps app on phones and
 * maps.google.com on desktop, with the route to the place's exact coordinates.
 */
export function directionsHref(): string {
  const { latitude, longitude } = site.location;
  return `https://www.google.com/maps/dir/?api=1&destination=${latitude}%2C${longitude}&travelmode=driving`;
}
