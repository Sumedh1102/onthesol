"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { DISCOUNT_TYPES, OFFER_SCOPES, parsePercent, parseRupees } from "@/lib/offers";
import { isoDate, uuid } from "@/lib/validation";
import { assertPermission } from "@/server/auth/guards";
import { refreshPublicPages } from "@/server/cache";
import { createOffer, deleteOffer, setOfferActive, setOfferArchived, updateOffer, type OfferInput } from "@/server/services/offers";
import { formObject, toActionError, type ActionResult } from "./result";

/**
 * Offers & Discounts (/admin/offers). ADMIN-only: every action checks the permission on the
 * server. The service re-validates everything (dates, discount type and value, sport/court)
 * before saving.
 */

const DENIED = "Only an administrator can manage offers.";

const optionalId = z
  .string()
  .trim()
  .transform((v) => v || null)
  .pipe(uuid.nullable());

const offerSchema = z
  .object({
    name: z
      .string()
      .transform((v) => v.replace(/\s+/g, " ").trim())
      .pipe(z.string().min(2, "Give the offer a name").max(80, "Keep the name under 80 characters")),
    discountType: z.enum(DISCOUNT_TYPES, { error: "Choose a percentage or a fixed amount discount" }).default("PERCENT"),
    discount: z.string().optional().default(""),
    amount: z.string().optional().default(""),
    validFrom: isoDate,
    validUntil: isoDate,
    scope: z.enum(OFFER_SCOPES, { error: "Choose what the offer applies to" }),
    sportId: optionalId.optional().default(null),
    courtId: optionalId.optional().default(null),
    status: z.enum(["ACTIVE", "INACTIVE"], { error: "Choose a status" }),
  })
  .superRefine((o, ctx) => {
    if (o.discountType === "PERCENT" && parsePercent(o.discount) === null) {
      ctx.addIssue({ code: "custom", path: ["discount"], message: "Enter a percentage above 0 and up to 90 (at most two decimals)" });
    }
    if (o.discountType === "FIXED" && parseRupees(o.amount) === null) {
      ctx.addIssue({ code: "custom", path: ["amount"], message: "Enter an amount from ₹1 to ₹50,000 (at most two decimals)" });
    }
  })
  .refine((o) => o.validUntil >= o.validFrom, { message: "The end date can't be earlier than the start date", path: ["validUntil"] })
  .refine((o) => o.scope !== "SPORT" || !!o.sportId, { message: "Choose a sport", path: ["sportId"] })
  .refine((o) => o.scope !== "COURT" || !!o.courtId, { message: "Choose a court", path: ["courtId"] });

function toInput(o: z.infer<typeof offerSchema>): OfferInput {
  return {
    name: o.name,
    discountType: o.discountType,
    discountBps: o.discountType === "PERCENT" ? parsePercent(o.discount) : null,
    amountOff: o.discountType === "FIXED" ? parseRupees(o.amount) : null,
    validFrom: o.validFrom,
    validUntil: o.validUntil,
    scope: o.scope,
    sportId: o.scope === "SPORT" ? o.sportId : null,
    courtId: o.scope === "COURT" ? o.courtId : null,
    isActive: o.status === "ACTIVE",
  };
}

function refresh() {
  revalidatePath("/admin/offers", "layout");
  refreshPublicPages();
}

export async function createOfferAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  try {
    const admin = await assertPermission("offers.manage", DENIED);
    const input = toInput(offerSchema.parse(formObject(formData)));
    await createOffer(input, admin.id);
    refresh();
  } catch (err) {
    return toActionError(err);
  }
  redirect("/admin/offers?notice=created");
}

export async function updateOfferAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  let id: string;
  try {
    const admin = await assertPermission("offers.manage", DENIED);
    const form = formObject(formData);
    id = uuid.parse(form.offerId);
    await updateOffer(id, toInput(offerSchema.parse(form)), admin.id);
    refresh();
  } catch (err) {
    return toActionError(err);
  }
  redirect("/admin/offers?notice=updated");
}

const idSchema = z.object({ offerId: uuid });

export async function setOfferActiveAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  try {
    const admin = await assertPermission("offers.manage", DENIED);
    const { offerId, active } = idSchema.extend({ active: z.enum(["yes", "no"]) }).parse(formObject(formData));
    await setOfferActive(offerId, active === "yes", admin.id);
    refresh();
    return { ok: true, message: active === "yes" ? "Offer activated." : "Offer deactivated." };
  } catch (err) {
    return toActionError(err);
  }
}

export async function setOfferArchivedAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  try {
    const admin = await assertPermission("offers.manage", DENIED);
    const { offerId, archived } = idSchema.extend({ archived: z.enum(["yes", "no"]) }).parse(formObject(formData));
    await setOfferArchived(offerId, archived === "yes", admin.id);
    refresh();
    return { ok: true, message: archived === "yes" ? "Offer archived. It no longer applies to new bookings." : "Offer restored as inactive. Activate it when ready." };
  } catch (err) {
    return toActionError(err);
  }
}

export async function deleteOfferAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  try {
    const admin = await assertPermission("offers.manage", DENIED);
    const { offerId } = idSchema.parse(formObject(formData));
    await deleteOffer(offerId, admin.id);
    refresh();
    return { ok: true, message: "Offer deleted." };
  } catch (err) {
    return toActionError(err);
  }
}
