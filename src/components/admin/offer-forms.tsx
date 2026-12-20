"use client";

import { useActionState, useEffect, useState, type ReactNode } from "react";
import { submitWithoutReset } from "@/components/forms/submit-without-reset";
import Link from "next/link";
import { Button, buttonClass, Spinner } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/field";
import { formatMoney } from "@/lib/format";
import { formatPercent, offerDiscount, parsePercent, parseRupees, PRESET_AMOUNTS, PRESET_PERCENTAGES, type DiscountType, type OfferScopeValue } from "@/lib/offers";
import { cn } from "@/lib/utils";
import { createOfferAction, deleteOfferAction, setOfferActiveAction, setOfferArchivedAction, updateOfferAction } from "@/server/actions/offers";
import type { ActionResult } from "@/server/actions/result";
import { FormMessage, fieldError } from "./form-message";

export type OfferFormValue = {
  id?: string;
  name: string;
  discountType: DiscountType;
  discountBps: number | null;
  amountOff: number | null;
  validFrom: string;
  validUntil: string;
  scope: OfferScopeValue;
  sportId: string | null;
  courtId: string | null;
  isActive: boolean;
};

export type OfferTargets = {
  sports: { id: string; name: string }[];
  courts: { id: string; name: string; sportId: string; status: string }[];
};

const SCOPE_OPTIONS: { value: OfferScopeValue; title: string; text: string }[] = [
  { value: "ALL", title: "All sports", text: "Every court" },
  { value: "SPORT", title: "A specific sport", text: "All courts of one sport" },
  { value: "COURT", title: "A specific court", text: "One court only" },
];

/** A labelled radio card (used for applicability and status). */
function Choice({ name, value, checked, onChange, title, text }: { name: string; value: string; checked: boolean; onChange: () => void; title: string; text?: string }) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-xl border-2 px-4 py-3 transition-colors",
        checked ? "border-sun bg-sun-soft" : "border-line bg-white hover:border-ink/30",
      )}
    >
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} className="mt-1 accent-[var(--color-sun)]" />
      <span>
        <span className="block text-sm font-semibold">{title}</span>
        {text ? <span className="block text-xs text-muted">{text}</span> : null}
      </span>
    </label>
  );
}

/**
 * Create / edit an offer: name, percentage (quick picks or a custom value), validity dates,
 * applicability (all sports, one sport or one court, from the live catalogue) and status. The
 * server validates every field again; this form only gives instant feedback and a preview.
 */
export function OfferForm({ offer, targets, today }: { offer?: OfferFormValue; targets: OfferTargets; today: string }) {
  const editing = !!offer?.id;
  const [state, dispatch, pending] = useActionState(editing ? updateOfferAction : createOfferAction, null);
  const [discountType, setDiscountType] = useState<DiscountType>(offer?.discountType ?? "PERCENT");
  const [discount, setDiscount] = useState(offer?.discountBps ? formatPercent(offer.discountBps).replace("%", "") : "");
  const [amount, setAmount] = useState(offer?.amountOff ? String(offer.amountOff / 100).replace(/\.0+$/, "") : "");
  const [validFrom, setValidFrom] = useState(offer?.validFrom ?? today);
  const [validUntil, setValidUntil] = useState(offer?.validUntil ?? today);
  const [scope, setScope] = useState<OfferScopeValue>(offer?.scope ?? "ALL");
  const [sportId, setSportId] = useState(offer?.sportId ?? targets.sports[0]?.id ?? "");
  const [courtId, setCourtId] = useState(offer?.courtId ?? targets.courts[0]?.id ?? "");
  const [status, setStatus] = useState(offer?.isActive === false ? "INACTIVE" : "ACTIVE");

  const bps = parsePercent(discount);
  const paise = parseRupees(amount);
  const fixed = discountType === "FIXED";
  const valueOk = fixed ? paise !== null : bps !== null;
  const terms = { discountType, discountBps: fixed ? null : bps, amountOff: fixed ? paise : null };
  const datesBad = !!validFrom && !!validUntil && validUntil < validFrom;
  const sportName = (id: string) => targets.sports.find((s) => s.id === id)?.name ?? "";
  // Worked example on Badminton Court 1's rate card: ₹500 first hour, ₹400 second, ₹450 each after.
  const examples = [
    { hours: 1, subtotal: 50_000 },
    { hours: 2, subtotal: 90_000 },
    { hours: 3, subtotal: 135_000 },
    { hours: 4, subtotal: 180_000 },
  ];

  return (
    <form onSubmit={submitWithoutReset(dispatch)} className="space-y-6 p-5 sm:p-6" noValidate>
      {offer?.id ? <input type="hidden" name="offerId" value={offer.id} /> : null}
      <FormMessage state={state} />

      <Field id="offer-name" label="Offer name" hint="Shown to customers in the price breakdown, e.g. Summer Special." error={fieldError(state, "name")}>
        <Input id="offer-name" name="name" maxLength={80} defaultValue={offer?.name ?? ""} placeholder="Summer Special" required autoComplete="off" />
      </Field>

      <fieldset className="space-y-3">
        <legend className="mb-2 text-sm font-semibold">Discount type</legend>
        <div className="grid gap-2 sm:max-w-xl sm:grid-cols-2">
          <Choice name="discountType" value="PERCENT" checked={!fixed} onChange={() => setDiscountType("PERCENT")} title="Percentage discount" text="e.g. 10%, 20%, 50% OFF" />
          <Choice name="discountType" value="FIXED" checked={fixed} onChange={() => setDiscountType("FIXED")} title="Fixed amount discount (₹)" text="e.g. ₹100 OFF, once per booking" />
        </div>

        {!fixed ? (
          <Field id="offer-discount" label="Discount percentage" hint="Pick one or type any percentage above 0 and up to 90 (e.g. 12.5)." error={fieldError(state, "discount") ?? (discount && bps === null ? "Enter a percentage above 0 and up to 90 (at most two decimals)." : undefined)}>
            <div className="flex flex-wrap items-center gap-2">
              <div role="group" aria-label="Quick picks" className="flex flex-wrap gap-2">
                {PRESET_PERCENTAGES.map((p) => (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={bps === p * 100}
                    onClick={() => setDiscount(String(p))}
                    className={cn(
                      "h-10 rounded-full border-2 px-4 text-sm font-bold transition-colors",
                      bps === p * 100 ? "border-sun bg-sun text-white" : "border-line bg-white text-ink hover:border-sun/60",
                    )}
                  >
                    {p}%
                  </button>
                ))}
              </div>
              <div className="relative w-32">
                <Input
                  id="offer-discount"
                  name="discount"
                  inputMode="decimal"
                  autoComplete="off"
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value)}
                  placeholder="Custom"
                  className="tabular pr-8"
                  aria-invalid={!!discount && bps === null}
                />
                <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-muted">
                  %
                </span>
              </div>
            </div>
          </Field>
        ) : (
          <Field id="offer-amount" label="Amount off (₹)" hint="Taken off once per booking, not per hour. Pick one or type any amount from ₹1 to ₹50,000." error={fieldError(state, "amount") ?? (amount && paise === null ? "Enter an amount from ₹1 to ₹50,000 (at most two decimals)." : undefined)}>
            <div className="flex flex-wrap items-center gap-2">
              <div role="group" aria-label="Quick picks" className="flex flex-wrap gap-2">
                {PRESET_AMOUNTS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={paise === r * 100}
                    onClick={() => setAmount(String(r))}
                    className={cn(
                      "h-10 rounded-full border-2 px-4 text-sm font-bold transition-colors",
                      paise === r * 100 ? "border-sun bg-sun text-white" : "border-line bg-white text-ink hover:border-sun/60",
                    )}
                  >
                    ₹{r}
                  </button>
                ))}
              </div>
              <div className="relative w-36">
                <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-muted">
                  ₹
                </span>
                <Input
                  id="offer-amount"
                  name="amount"
                  inputMode="decimal"
                  autoComplete="off"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="Custom"
                  className="tabular pl-8"
                  aria-invalid={!!amount && paise === null}
                />
              </div>
            </div>
          </Field>
        )}

        {valueOk ? (
          <div className="rounded-xl bg-paper px-3 py-2.5 text-xs text-muted" data-testid="offer-example">
            <p className="mb-1.5 font-semibold text-ink">Example on Badminton Court 1 (₹500 first hour, ₹400 second, ₹450 each after) — the first hour is never discounted:</p>
            <ul className="grid gap-x-6 gap-y-0.5 sm:grid-cols-2">
              {examples.map((e) => {
                const off = e.hours >= 2 ? offerDiscount(terms, e.subtotal, 50_000) : 0;
                return (
                  <li key={e.hours} className="tabular">
                    {e.hours} {e.hours === 1 ? "hour" : "hours"}: {formatMoney(e.subtotal)} →{" "}
                    <span className="font-semibold text-ink">{formatMoney(e.subtotal - off)}</span>
                    {e.hours === 1 ? " (no offer)" : off ? ` (−${formatMoney(off)})` : ""}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="offer-from" label="Valid from" hint="First booking date the discount applies to." error={fieldError(state, "validFrom")}>
          <Input id="offer-from" name="validFrom" type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} required />
        </Field>
        <Field
          id="offer-until"
          label="Valid until"
          hint="Last booking date (inclusive)."
          error={fieldError(state, "validUntil") ?? (datesBad ? "The end date can't be earlier than the start date." : undefined)}
        >
          <Input id="offer-until" name="validUntil" type="date" value={validUntil} min={validFrom || undefined} onChange={(e) => setValidUntil(e.target.value)} required aria-invalid={datesBad} />
        </Field>
      </div>
      <p className="-mt-3 text-xs text-muted">Dates are booking dates (the day played, India time), not the day the customer books.</p>

      <fieldset className="space-y-3">
        <legend className="mb-2 text-sm font-semibold">Offer applicability</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {SCOPE_OPTIONS.map((o) => (
            <Choice key={o.value} name="scope" value={o.value} checked={scope === o.value} onChange={() => setScope(o.value)} title={o.title} text={o.text} />
          ))}
        </div>
        {scope === "SPORT" ? (
          <Field id="offer-sport" label="Sport" error={fieldError(state, "sportId")}>
            <Select id="offer-sport" name="sportId" value={sportId} onChange={(e) => setSportId(e.target.value)}>
              {targets.sports.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        {scope === "COURT" ? (
          <Field id="offer-court" label="Court" error={fieldError(state, "courtId")}>
            <Select id="offer-court" name="courtId" value={courtId} onChange={(e) => setCourtId(e.target.value)}>
              {targets.courts.map((c) => (
                <option key={c.id} value={c.id}>
                  {sportName(c.sportId)} · {c.name}
                  {c.status === "ACTIVE" ? "" : c.status === "COMING_SOON" ? " (coming soon)" : " (maintenance)"}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-sm font-semibold">Status</legend>
        <div className="grid gap-2 sm:max-w-md sm:grid-cols-2">
          <Choice name="status" value="ACTIVE" checked={status === "ACTIVE"} onChange={() => setStatus("ACTIVE")} title="Active" text="Applies automatically in its dates" />
          <Choice name="status" value="INACTIVE" checked={status === "INACTIVE"} onChange={() => setStatus("INACTIVE")} title="Inactive" text="Saved, never applied" />
        </div>
      </fieldset>

      <div className="rounded-xl border border-line bg-paper px-4 py-3 text-xs leading-relaxed text-muted">
        Offers apply to hourly bookings of 2 or more slots booked together — not to a single 1-hour slot, and not to monthly plans. The discount applies only from the 2nd hour onwards: the
        first hour is always charged in full, and at least ₹1 is always left to pay. If several offers apply to the same booking, only the one that saves the customer the most is given —
        offers never stack. Bookings already made keep the price they were charged.
      </div>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" size="lg" disabled={pending || datesBad}>
          {pending ? <Spinner /> : null} {editing ? "Save offer" : "Create Offer"}
        </Button>
      </div>
    </form>
  );
}

type Pending = "toggle" | "archive" | "restore" | "delete" | null;

/** One table row's actions: activate/deactivate, archive/restore and delete, each confirmed first. */
export function OfferRowActions({ offer }: { offer: { id: string; name: string; isActive: boolean; archived: boolean; bookingCount: number } }) {
  const [pending, setPending] = useState<Pending>(null);
  const close = () => setPending(null);
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {!offer.archived ? (
        <>
          <Link href={`/admin/offers/${offer.id}`} className={buttonClass({ variant: "dark", size: "sm" })}>
            Edit
          </Link>
          <Button variant="outline" size="sm" onClick={() => setPending("toggle")}>
            {offer.isActive ? "Deactivate" : "Activate"}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setPending("archive")}>
            Archive
          </Button>
        </>
      ) : (
        <Button variant="outline" size="sm" onClick={() => setPending("restore")}>
          Restore
        </Button>
      )}
      {offer.bookingCount === 0 ? (
        <Button variant="ghost" size="sm" className="text-danger" onClick={() => setPending("delete")}>
          Delete
        </Button>
      ) : null}

      {pending === "toggle" ? (
        <ConfirmDialog
          title={offer.isActive ? "Deactivate offer?" : "Activate offer?"}
          description={offer.isActive ? `${offer.name} stops applying to new bookings straight away.` : `${offer.name} applies automatically to bookings in its dates.`}
          confirmLabel={offer.isActive ? "Deactivate" : "Activate"}
          action={setOfferActiveAction}
          fields={{ offerId: offer.id, active: offer.isActive ? "no" : "yes" }}
          onClose={close}
        />
      ) : null}
      {pending === "archive" ? (
        <ConfirmDialog
          title="Archive offer?"
          description={`${offer.name} is switched off and moved to the archive. Bookings that used it keep their discount. You can restore it later.`}
          confirmLabel="Archive"
          action={setOfferArchivedAction}
          fields={{ offerId: offer.id, archived: "yes" }}
          onClose={close}
        />
      ) : null}
      {pending === "restore" ? (
        <ConfirmDialog
          title="Restore offer?"
          description={`${offer.name} comes back as inactive. Activate it when you want it to apply again.`}
          confirmLabel="Restore"
          action={setOfferArchivedAction}
          fields={{ offerId: offer.id, archived: "no" }}
          onClose={close}
        />
      ) : null}
      {pending === "delete" ? (
        <ConfirmDialog
          title="Delete offer?"
          description={`${offer.name} is deleted permanently. No booking has used it.`}
          confirmLabel="Delete"
          danger
          action={deleteOfferAction}
          fields={{ offerId: offer.id }}
          onClose={close}
        />
      ) : null}
    </div>
  );
}

function ConfirmDialog({
  title,
  description,
  confirmLabel,
  danger,
  action,
  fields,
  onClose,
  children,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  action: (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>;
  fields: Record<string, string>;
  onClose: () => void;
  children?: ReactNode;
}) {
  const [state, dispatch, pending] = useActionState(action, null);
  useEffect(() => {
    if (state?.ok) {
      const t = setTimeout(onClose, 900);
      return () => clearTimeout(t);
    }
  }, [state, onClose]);
  return (
    <Dialog open onClose={onClose} title={title} description={description} dismissible={!pending} className="sm:w-[min(30rem,calc(100vw-2rem))]">
      <form onSubmit={submitWithoutReset(dispatch)} className="space-y-4" noValidate>
        {Object.entries(fields).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        {state ? (
          <p role="status" className={state.ok ? "text-sm text-success" : "text-sm text-danger"}>
            {state.ok ? (state.message ?? "Done.") : state.error}
          </p>
        ) : null}
        {children}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" variant={danger ? "danger" : "primary"} disabled={pending || !!state?.ok}>
            {pending ? <Spinner /> : null} {confirmLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
