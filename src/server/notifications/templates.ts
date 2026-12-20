/**
 * HTML + plain-text emails sent when a booking is paid: the customer's receipt email and the
 * owner's booking notification. Pure functions of the receipt model (lib/receipt.ts), so they
 * show exactly what the attached PDF shows.
 */
import { isPlaceholder, site } from "@/content/site";
import type { Receipt } from "@/lib/receipt";
import { formatDate, formatMoney } from "@/lib/format";

export type RenderedEmail = { subject: string; html: string; text: string };

const BRAND = site.brand.primary;
const C = { ink: "#0B3326", sun: "#E2680C", neon: "#F7931E", paper: "#F6F2EA", line: "#E4DED2", muted: "#5F665F" };

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Header-safe single line (no CR/LF), for subjects. */
const oneLine = (v: string) => v.replace(/[\r\n]+/g, " ").trim();

function table(title: string, rows: [string, string][]): string {
  const body = rows
    .map(
      ([k, v]) =>
        `<tr><td style="padding:8px 12px;border-bottom:1px solid ${C.line};color:${C.muted};font-size:14px;width:42%;vertical-align:top">${escapeHtml(k)}</td><td style="padding:8px 12px;border-bottom:1px solid ${C.line};color:${C.ink};font-size:14px;font-weight:600">${escapeHtml(v)}</td></tr>`,
    )
    .join("");
  return `<h2 style="margin:28px 0 8px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:${C.ink}">${escapeHtml(title)}</h2><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background:#ffffff;border:1px solid ${C.line};border-radius:8px">${body}</table>`;
}

function amountTable(receipt: Receipt): string {
  const rows = receipt.amountRows.slice(0, -1);
  const [label, value] = receipt.amountRows[receipt.amountRows.length - 1]!;
  return (
    table("Payment breakdown", rows) +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:8px;background:${C.ink};border-radius:8px"><tr><td style="padding:14px 16px;color:#ffffff;font-weight:700;font-size:15px">${escapeHtml(label)}</td><td align="right" style="padding:14px 16px;color:${C.neon};font-weight:800;font-size:20px">${escapeHtml(value)}</td></tr></table>`
  );
}

function layout(opts: { preheader: string; title: string; intro: string; body: string; footer: string }): string {
  const address = site.contact.addressLines.filter((l) => !isPlaceholder(l)).join(", ");
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(opts.title)}</title></head>
<body style="margin:0;padding:0;background:${C.paper};font-family:Arial,Helvetica,sans-serif;color:${C.ink}">
<span style="display:none;max-height:0;overflow:hidden">${escapeHtml(opts.preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.paper}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:${C.ink};padding:22px 28px;border-bottom:4px solid ${C.sun}"><div style="color:#ffffff;font-size:20px;font-weight:800;letter-spacing:.02em">${escapeHtml(site.name)}</div><div style="color:${C.neon};font-size:13px;font-style:italic;font-weight:700;margin-top:4px">${escapeHtml(site.motto)}</div></td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 12px;font-size:22px;color:${C.ink}">${escapeHtml(opts.title)}</h1>
${opts.intro}
${opts.body}
${opts.footer}
</td></tr>
<tr><td style="background:${C.paper};padding:18px 28px;font-size:12px;color:${C.muted};line-height:1.6">${escapeHtml(site.name)}<br>${escapeHtml(site.contact.phones.join(" / "))} · ${escapeHtml(site.contact.email)}${address ? `<br>${escapeHtml(address)}` : ""}</td></tr>
</table></td></tr></table></body></html>`;
}

const p = (html: string) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:${C.ink}">${html}</p>`;

function textRows(title: string, rows: [string, string][]): string {
  return [title.toUpperCase(), ...rows.map(([k, v]) => `${k}: ${v}`)].join("\n");
}

const receiptRows = (r: Receipt): [string, string][] => [
  ["Receipt number", r.receiptNumber],
  ["Booking reference ID", r.bookingCode],
  ["Payment status", r.paymentStatus],
  ["Payment method", r.paymentMethod],
  ["Razorpay Payment ID", r.paymentId],
  ["Payment completed", `${r.paidDate}, ${r.paidTime}`],
];
const bookingRows = (r: Receipt): [string, string][] => [["Booking reference ID", r.bookingCode], ["Sport", r.sportName], ["Court", r.courtName], ...r.bookingRows];

/** The customer's email: confirmation + receipt summary; the PDF receipt is attached. */
export function customerReceiptEmail(r: Receipt, opts: { bookingUrl: string }): RenderedEmail {
  const subject = oneLine(`Booking Confirmed – ${BRAND} | ${r.bookingCode}`);
  const intro =
    p(`Hello ${escapeHtml(r.customer.name)},`) +
    p(`Your payment has been successfully received, and your court booking at ${escapeHtml(site.name)} has been confirmed.`) +
    p("Please find your official payment receipt attached to this email.");
  const body =
    table("Your booking", [["Sport", r.sportName], ["Court", r.courtName], ...r.bookingRows]) +
    table("Receipt", receiptRows(r)) +
    amountTable(r) +
    `<p style="margin:24px 0 0"><a href="${escapeHtml(opts.bookingUrl)}" style="display:inline-block;background:${C.sun};color:#ffffff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:8px">View your booking</a></p>`;
  const footer =
    `<div style="margin-top:28px">` +
    p(`Thank you for choosing ${escapeHtml(BRAND)}!`) +
    p("See you on the court.") +
    p(`Regards,<br><strong>${escapeHtml(site.name)}</strong>`) +
    `</div>`;
  const text = [
    `Hello ${r.customer.name},`,
    "",
    `Your payment has been successfully received, and your court booking at ${site.name} has been confirmed.`,
    "",
    "Please find your official payment receipt attached to this email.",
    "",
    textRows("Your booking", [["Sport", r.sportName], ["Court", r.courtName], ...r.bookingRows]),
    "",
    textRows("Receipt", receiptRows(r)),
    "",
    textRows("Payment breakdown", r.amountRows),
    "",
    `View your booking: ${opts.bookingUrl}`,
    "",
    `Thank you for choosing ${BRAND}!`,
    "",
    "See you on the court.",
    "",
    "Regards,",
    site.name,
  ].join("\n");
  return { subject, text, html: layout({ preheader: `Booking ${r.bookingCode} confirmed – receipt ${r.receiptNumber} attached.`, title: "Booking confirmed", intro, body, footer }) };
}

/** The owner's notification: every booking, customer and payment detail; the same PDF is attached. */
export function ownerNotificationEmail(r: Receipt, opts: { adminUrl: string }): RenderedEmail {
  const subject = oneLine(`NEW BOOKING CONFIRMED – ${r.customer.name} – ${BRAND}`);
  const customer: [string, string][] = [
    ["Customer name", r.customer.name],
    ["Customer email address", r.customer.email],
    ["Customer mobile number", r.customer.phone],
  ];
  const payment: [string, string][] = [
    ["Payment status", "SUCCESSFUL"],
    ["Payment gateway", "Razorpay"],
    ["Razorpay Payment ID", r.paymentId],
    ["Receipt number", r.receiptNumber],
    ["Total amount paid", r.amountRows[r.amountRows.length - 1]![1]],
    ["Payment completion date", r.paidDate],
    ["Payment completion time", r.paidTime],
  ];
  const intro = p(`A new booking has been successfully completed on the ${escapeHtml(BRAND)} website.`);
  const body =
    table("Customer details", customer) +
    table("Booking details", bookingRows(r)) +
    table("Payment details", payment) +
    amountTable(r) +
    `<p style="margin:20px 0 0;font-size:14px;color:${C.muted}">The official PDF receipt (${escapeHtml(r.receiptNumber)}) is attached. <a href="${escapeHtml(opts.adminUrl)}" style="color:${C.sun};font-weight:700">Open in admin</a></p>`;
  const footer = `<div style="margin-top:24px">` + p("<strong>This booking has been successfully confirmed, and the payment has been received.</strong>") + p(escapeHtml(site.name) + ".") + `</div>`;
  const text = [
    "NEW COURT BOOKING CONFIRMED",
    "",
    `A new booking has been successfully completed on the ${BRAND} website.`,
    "",
    textRows("Customer details", customer),
    "",
    textRows("Booking details", bookingRows(r)),
    "",
    textRows("Payment details", payment),
    "",
    textRows("Payment breakdown", r.amountRows),
    "",
    `The official PDF receipt (${r.receiptNumber}) is attached.`,
    `Admin: ${opts.adminUrl}`,
    "",
    "This booking has been successfully confirmed, and the payment has been received.",
    "",
    `${site.name}.`,
  ].join("\n");
  return { subject, text, html: layout({ preheader: `${r.customer.name} · ${r.courtName} · ${r.bookingCode}`, title: "NEW COURT BOOKING CONFIRMED", intro, body, footer }) };
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Cancellation by the academy, with a cash refund                           */
/* ────────────────────────────────────────────────────────────────────────── */

/** What the customer is told when the academy cancels a paid booking. Amounts in paise. */
export type CancellationNotice = {
  bookingCode: string;
  customerName: string;
  sportName: string;
  courtName: string;
  /** "Tue, 5 Jan 2027" or the rental period. */
  dateLabel: string;
  /** "7:00 AM – 9:00 AM". */
  timeLabel: string;
  amountPaid: number;
  reason: string;
  refund: { amount: number; status: "PENDING" | "COMPLETED"; refundedOn: string | null };
};

function refundRows(n: CancellationNotice): [string, string][] {
  return [
    ["Refund amount", formatMoney(n.refund.amount)],
    ["Refund method", "Cash, at the academy"],
    ["Refund status", n.refund.status === "COMPLETED" ? `Refunded in cash${n.refund.refundedOn ? ` on ${formatDate(n.refund.refundedOn, "long")}` : ""}` : "Pending: the academy will hand over your refund in cash"],
  ];
}

function cancelledRows(n: CancellationNotice): [string, string][] {
  return [
    ["Booking reference ID", n.bookingCode],
    ["Sport", n.sportName],
    ["Court", n.courtName],
    ["Date", n.dateLabel],
    ["Time", n.timeLabel],
    ["Amount paid", formatMoney(n.amountPaid)],
    ["Reason", n.reason],
  ];
}

const contactLine = () => `If you have any questions, call us on ${site.contact.phones.join(" / ")} or reply to this email.`;

/** Sent when an administrator cancels a paid booking. Never mentions an online (Razorpay) refund. */
export function bookingCancelledEmail(n: CancellationNotice, opts: { bookingUrl: string }): RenderedEmail {
  const subject = oneLine(`Booking Cancelled – ${BRAND} | ${n.bookingCode}`);
  const pending = n.refund.status === "PENDING";
  const refundSentence = pending
    ? `Your refund of ${formatMoney(n.refund.amount)} will be given to you in cash by the academy.`
    : `Your refund of ${formatMoney(n.refund.amount)} has been given to you in cash.`;
  const intro =
    p(`Hello ${escapeHtml(n.customerName)},`) +
    p(`Your booking at ${escapeHtml(site.name)} has been cancelled, and the court slot below is no longer reserved for you.`) +
    p(escapeHtml(refundSentence));
  const body =
    table("Cancelled booking", cancelledRows(n)) +
    table("Your refund", refundRows(n)) +
    `<p style="margin:24px 0 0"><a href="${escapeHtml(opts.bookingUrl)}" style="display:inline-block;background:${C.sun};color:#ffffff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:8px">View your booking</a></p>`;
  const footer = `<div style="margin-top:28px">` + p(escapeHtml(contactLine())) + p(`Regards,<br><strong>${escapeHtml(site.name)}</strong>`) + `</div>`;
  const text = [
    `Hello ${n.customerName},`,
    "",
    `Your booking at ${site.name} has been cancelled, and the court slot below is no longer reserved for you.`,
    refundSentence,
    "",
    textRows("Cancelled booking", cancelledRows(n)),
    "",
    textRows("Your refund", refundRows(n)),
    "",
    `View your booking: ${opts.bookingUrl}`,
    "",
    contactLine(),
    "",
    "Regards,",
    site.name,
  ].join("\n");
  return { subject, text, html: layout({ preheader: `Booking ${n.bookingCode} cancelled – ${pending ? "cash refund pending" : "refunded in cash"}.`, title: "Booking cancelled", intro, body, footer }) };
}

/** Sent when the administrator records that the cash refund has been handed over. */
export function cashRefundCompletedEmail(n: CancellationNotice, opts: { bookingUrl: string }): RenderedEmail {
  const subject = oneLine(`Refund Completed – ${BRAND} | ${n.bookingCode}`);
  const sentence = `Your cash refund of ${formatMoney(n.refund.amount)} for the cancelled booking ${n.bookingCode} has been completed${n.refund.refundedOn ? ` on ${formatDate(n.refund.refundedOn, "long")}` : ""}.`;
  const intro = p(`Hello ${escapeHtml(n.customerName)},`) + p(escapeHtml(sentence));
  const body = table("Your refund", refundRows(n)) + table("Cancelled booking", cancelledRows(n).filter(([k]) => k !== "Reason"));
  const footer = `<div style="margin-top:28px">` + p(escapeHtml(contactLine())) + p(`Regards,<br><strong>${escapeHtml(site.name)}</strong>`) + `</div>`;
  const text = [
    `Hello ${n.customerName},`,
    "",
    sentence,
    "",
    textRows("Your refund", refundRows(n)),
    "",
    textRows("Cancelled booking", cancelledRows(n).filter(([k]) => k !== "Reason")),
    "",
    `View your booking: ${opts.bookingUrl}`,
    "",
    contactLine(),
    "",
    "Regards,",
    site.name,
  ].join("\n");
  return { subject, text, html: layout({ preheader: `Cash refund for ${n.bookingCode} completed.`, title: "Refund completed", intro, body, footer }) };
}
