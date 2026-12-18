import "server-only";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { isPlaceholder, site } from "@/content/site";
import type { Receipt } from "@/lib/receipt";
import { LOGO_JPEG_BASE64, LOGO_JPEG_HEIGHT, LOGO_JPEG_WIDTH } from "./logo";

/**
 * Renders the official payment receipt (lib/receipt.ts) as an A4 PDF. The same function makes
 * the attachment of both emails and the download on the booking page, and it is dated with the
 * payment time, so every copy of a receipt carries the same content.
 *
 * Uses pdf-lib's built-in Helvetica (no font files to ship). Helvetica covers Latin text only,
 * so ₹ is written "Rs." and other characters it can't draw are simplified (see pdfText).
 */

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 44;
const INK = rgb(0x0b / 255, 0x33 / 255, 0x26 / 255);
const SUN = rgb(0xe2 / 255, 0x68 / 255, 0x0c / 255);
const PAPER = rgb(0xf6 / 255, 0xf2 / 255, 0xea / 255);
const MUTED = rgb(0.38, 0.4, 0.38);
const LINE = rgb(0.86, 0.84, 0.8);
const WHITE = rgb(1, 1, 1);

/** Characters Helvetica (WinAnsi) can draw beyond Latin-1. */
const WIN_ANSI_EXTRA = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");

/** Makes text drawable with the standard PDF fonts: ₹ → "Rs. ", − → "-", accents dropped, anything else → "?". */
export function pdfText(value: string): string {
  return value
    .replace(/₹/g, "Rs. ")
    .replace(/[−‐‑]/g, "-")
    .replace(/[   ]/g, " ")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split("")
    .map((c) => {
      const code = c.charCodeAt(0);
      if (c === "\n") return " ";
      if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa1 && code <= 0xff) || WIN_ANSI_EXTRA.has(c)) return c;
      return "?";
    })
    .join("");
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const words = pdfText(text).split(" ");
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= width || !line) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

type Fonts = { regular: PDFFont; bold: PDFFont };

class Writer {
  y: number;
  constructor(
    readonly page: PDFPage,
    readonly fonts: Fonts,
  ) {
    this.y = A4[1] - MARGIN;
  }
  text(value: string, x: number, y: number, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; align?: "left" | "right" } = {}) {
    const size = opts.size ?? 10;
    const font = opts.bold ? this.fonts.bold : this.fonts.regular;
    const t = pdfText(value);
    const dx = opts.align === "right" ? font.widthOfTextAtSize(t, size) : 0;
    this.page.drawText(t, { x: x - dx, y, size, font, color: opts.color ?? INK });
  }
  /** Section heading with an orange underline. */
  heading(title: string, x = MARGIN) {
    this.y -= 20;
    this.text(title.toUpperCase(), x, this.y, { size: 10, bold: true, color: INK });
    this.y -= 6;
    this.page.drawRectangle({ x, y: this.y, width: 36, height: 2, color: SUN });
    this.y -= 2;
  }
  /** Label/value table rows from x, `width` wide. */
  rows(rows: [string, string][], opts: { x?: number; width?: number; labelWidth?: number } = {}) {
    const x = opts.x ?? MARGIN;
    const width = opts.width ?? A4[0] - 2 * MARGIN;
    const labelWidth = opts.labelWidth ?? 170;
    const valueX = x + labelWidth;
    const valueWidth = x + width - valueX - 4;
    for (const [label, value] of rows) {
      const lines = wrap(value, this.fonts.bold, 9, valueWidth);
      const height = 6 + lines.length * 11;
      this.y -= height;
      this.page.drawLine({ start: { x, y: this.y }, end: { x: x + width, y: this.y }, thickness: 0.5, color: LINE });
      const top = this.y + height - 12;
      this.text(label, x + 4, top, { size: 9, color: MUTED });
      lines.forEach((l, i) => this.text(l, valueX, top - i * 11, { size: 9, bold: true }));
    }
  }
  /** Two titled tables side by side; continues below the longer one. */
  columns(left: [string, [string, string][]], right: [string, [string, string][]]) {
    const gap = 18;
    const width = (A4[0] - 2 * MARGIN - gap) / 2;
    const start = this.y;
    this.heading(left[0]);
    this.rows(left[1], { width, labelWidth: 106 });
    const leftEnd = this.y;
    this.y = start;
    const x = MARGIN + width + gap;
    this.heading(right[0], x);
    this.rows(right[1], { x, width, labelWidth: 78 });
    this.y = Math.min(leftEnd, this.y);
  }
}

export async function renderReceiptPdf(
  receipt: Receipt,
  opts: { paidAt: Date; /** Test hook: where the content ended and where the footer starts (points from the bottom). */ onLayout?: (layout: { contentBottom: number; footerTop: number }) => void },
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Payment receipt ${receipt.receiptNumber} – ${site.name}`);
  doc.setAuthor(site.name);
  doc.setSubject(`Booking ${receipt.bookingCode}`);
  doc.setCreator(site.name);
  doc.setProducer(site.name);
  doc.setCreationDate(opts.paidAt);
  doc.setModificationDate(opts.paidAt);

  const page = doc.addPage(A4);
  const fonts = { regular: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
  const w = new Writer(page, fonts);
  const right = A4[0] - MARGIN;

  // ── Header: logo + academy details | receipt title ──
  const logo = await doc.embedJpg(Buffer.from(LOGO_JPEG_BASE64, "base64"));
  const logoH = 52;
  const logoW = (LOGO_JPEG_WIDTH / LOGO_JPEG_HEIGHT) * logoH;
  page.drawImage(logo, { x: MARGIN, y: w.y - logoH, width: logoW, height: logoH });
  w.text("PAYMENT RECEIPT", right, w.y - 18, { size: 17, bold: true, align: "right" });
  w.text(receipt.receiptNumber, right, w.y - 34, { size: 10.5, bold: true, color: SUN, align: "right" });
  w.text(`Date: ${receipt.issuedOn}`, right, w.y - 48, { size: 9, color: MUTED, align: "right" });
  w.y -= logoH + 14;

  const contact = [
    site.name,
    `Phone: ${site.contact.phones.filter((p) => !isPlaceholder(p)).join(" / ")}`,
    !isPlaceholder(site.contact.email) ? `Email: ${site.contact.email}` : null,
    site.contact.addressLines.filter((l) => !isPlaceholder(l)).join(", ") || null,
    site.url.startsWith("https://") ? `Website: ${site.url.replace(/^https:\/\//, "")}` : null,
  ].filter((l): l is string => !!l);
  contact.forEach((line, i) => {
    w.text(line, MARGIN, w.y, { size: i === 0 ? 10.5 : 8.5, bold: i === 0, color: i === 0 ? INK : MUTED });
    w.y -= i === 0 ? 13 : 11;
  });

  // Status banner
  w.y -= 6;
  page.drawRectangle({ x: MARGIN, y: w.y - 26, width: right - MARGIN, height: 26, color: PAPER });
  page.drawRectangle({ x: MARGIN, y: w.y - 26, width: 4, height: 26, color: SUN });
  w.text(`Payment status: ${receipt.paymentStatus}`, MARGIN + 14, w.y - 17, { size: 10.5, bold: true });
  w.text(`Booking ID: ${receipt.bookingCode}`, right - 10, w.y - 17, { size: 10.5, bold: true, align: "right" });
  w.y -= 26;

  w.columns(
    [
      "Receipt information",
      [
        ["Receipt number", receipt.receiptNumber],
        ["Booking ID", receipt.bookingCode],
        ["Receipt date", receipt.issuedOn],
        ["Payment status", receipt.paymentStatus],
        ["Payment method", receipt.paymentMethod],
        ["Razorpay Payment ID", receipt.paymentId],
        ["Paid on", `${receipt.paidDate}, ${receipt.paidTime}`],
      ],
    ],
    [
      "Customer information",
      [
        ["Name", receipt.customer.name],
        ["Email", receipt.customer.email],
        ["Mobile", receipt.customer.phone],
      ],
    ],
  );

  w.heading("Booking information");
  w.rows([["Sport", receipt.sportName], ["Court", receipt.courtName], ...receipt.bookingRows]);


  w.heading("Payment breakdown");
  const body = receipt.amountRows.slice(0, -1);
  const [finalLabel, finalValue] = receipt.amountRows[receipt.amountRows.length - 1]!;
  for (const [label, value] of body) {
    w.y -= 18;
    page.drawLine({ start: { x: MARGIN, y: w.y }, end: { x: right, y: w.y }, thickness: 0.5, color: LINE });
    w.text(label, MARGIN + 4, w.y + 6, { size: 9.5, color: MUTED });
    w.text(value, right - 8, w.y + 6, { size: 9.5, bold: true, align: "right" });
  }
  w.y -= 34;
  page.drawRectangle({ x: MARGIN, y: w.y, width: right - MARGIN, height: 30, color: INK });
  w.text(finalLabel.toUpperCase(), MARGIN + 10, w.y + 10, { size: 11.5, bold: true, color: WHITE });
  w.text(finalValue, right - 10, w.y + 9, { size: 14, bold: true, color: rgb(0xf7 / 255, 0x93 / 255, 0x1e / 255), align: "right" });

  // ── Footer ──
  const footY = MARGIN + 34;
  opts.onLayout?.({ contentBottom: w.y, footerTop: footY + 24 });
  page.drawLine({ start: { x: MARGIN, y: footY + 24 }, end: { x: right, y: footY + 24 }, thickness: 0.8, color: SUN });
  w.text(`Thank you for booking with ${site.name}.`, A4[0] / 2 + fonts.bold.widthOfTextAtSize(pdfText(`Thank you for booking with ${site.name}.`), 10.5) / 2, footY + 8, { size: 10.5, bold: true, align: "right" });
  const motto = pdfText(site.motto);
  w.text(motto, A4[0] / 2 + fonts.bold.widthOfTextAtSize(motto, 12) / 2, footY - 8, { size: 12, bold: true, color: SUN, align: "right" });
  const note = "This is a computer-generated receipt for a payment verified with Razorpay. No signature is required.";
  w.text(note, A4[0] / 2 + fonts.regular.widthOfTextAtSize(note, 7.5) / 2, footY - 24, { size: 7.5, color: MUTED, align: "right" });

  return doc.save({ useObjectStreams: false });
}
