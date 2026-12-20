"use client";

import { upload } from "@vercel/blob/client";
import { ArrowDown, ArrowUp, Eye, EyeOff, Film, ImageIcon, Trash2, UploadCloud, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useId, useRef, useState, useTransition } from "react";
import { submitWithoutReset } from "@/components/forms/submit-without-reset";
import { Badge } from "@/components/ui/badge";
import { Button, Spinner } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/field";
import { formatDate } from "@/lib/format";
import { ACCEPT_ATTRIBUTE, fileProblem, formatBytes, MAX_ALT, MAX_CAPTION, MAX_FILES_PER_UPLOAD, mediaKindOf, mediaPathname, MULTIPART_THRESHOLD } from "@/lib/media";
import { cn } from "@/lib/utils";
import { deleteMediaAction, moveMediaAction, registerMediaAction, setMediaPublishedAction, updateMediaAction } from "@/server/actions/media";
import type { ActionResult } from "@/server/actions/result";
import { FormMessage, fieldError } from "./form-message";

type Pending = {
  key: string;
  file: File;
  preview: string;
  kind: "IMAGE" | "VIDEO";
  caption: string;
  altText: string;
  status: "ready" | "uploading" | "done" | "error";
  progress: number;
  error?: string;
};

/** Intrinsic size of a photo or video, read in the browser (null if it can't be decoded). */
function measure(src: string, kind: "IMAGE" | "VIDEO"): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const done = (w: number, h: number) => resolve(w > 0 && h > 0 ? { width: Math.round(w), height: Math.round(h) } : null);
    if (kind === "IMAGE") {
      const img = new window.Image();
      img.onload = () => done(img.naturalWidth, img.naturalHeight);
      img.onerror = () => resolve(null);
      img.src = src;
    } else {
      const v = document.createElement("video");
      v.preload = "metadata";
      v.muted = true;
      v.onloadedmetadata = () => done(v.videoWidth, v.videoHeight);
      v.onerror = () => resolve(null);
      v.src = src;
    }
    setTimeout(() => resolve(null), 10_000);
  });
}

/**
 * Upload photos and videos: pick or drop several files, preview them, add captions and
 * alternative text, then upload. Each file goes straight from the browser to Blob storage (with
 * a short-lived token from /admin/media/upload) and is then registered with a server action,
 * which checks it in storage before saving it.
 */
const STREAMED_PROGRESS = !(process.env.NEXT_PUBLIC_VERCEL_BLOB_API_URL ?? "").startsWith("http://");

export function MediaUploader({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Pending[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [publish, setPublish] = useState(true);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);

  // Free preview URLs when items go away.
  const previews = useRef(new Set<string>());
  useEffect(() => {
    const set = previews.current;
    return () => set.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  const add = (files: FileList | File[]) => {
    setSummary(null);
    const list = Array.from(files);
    const bad: string[] = [];
    const next: Pending[] = [];
    for (const file of list) {
      const problem = fileProblem(file);
      if (problem) {
        bad.push(problem);
        continue;
      }
      const preview = URL.createObjectURL(file);
      previews.current.add(preview);
      next.push({ key: `${file.name}-${file.size}-${file.lastModified}-${Math.random()}`, file, preview, kind: mediaKindOf(file.type)!, caption: "", altText: "", status: "ready", progress: 0 });
    }
    setItems((cur) => {
      const merged = [...cur.filter((i) => i.status !== "done"), ...next];
      if (merged.length > MAX_FILES_PER_UPLOAD) bad.push(`Upload at most ${MAX_FILES_PER_UPLOAD} files at a time; the extra files were left out.`);
      return merged.slice(0, MAX_FILES_PER_UPLOAD);
    });
    setProblems(bad);
  };

  const update = (key: string, patch: Partial<Pending>) => setItems((cur) => cur.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  const remove = (key: string) =>
    setItems((cur) => {
      const it = cur.find((i) => i.key === key);
      if (it) {
        URL.revokeObjectURL(it.preview);
        previews.current.delete(it.preview);
      }
      return cur.filter((i) => i.key !== key);
    });

  const start = async () => {
    setBusy(true);
    setSummary(null);
    let ok = 0;
    let failed = 0;
    for (const it of items) {
      if (it.status === "done") continue;
      update(it.key, { status: "uploading", progress: 0, error: undefined });
      try {
        const pathname = mediaPathname(it.file.name, it.file.type);
        if (!pathname) throw new Error("This file type can't be uploaded.");
        const size = await measure(it.preview, it.kind);
        const blob = await upload(pathname, it.file, {
          access: "public",
          handleUploadUrl: "/admin/media/upload",
          clientPayload: JSON.stringify({ contentType: it.file.type }),
          contentType: it.file.type,
          multipart: it.file.size > MULTIPART_THRESHOLD,
          // Progress needs a streamed request body, which browsers send only over HTTP/2 (the
          // real Blob API); the plain-HTTP local stand-in gets an ordinary upload instead.
          ...(STREAMED_PROGRESS ? { onUploadProgress: (p: { percentage: number }) => update(it.key, { progress: Math.min(99, Math.round(p.percentage)) }) } : {}),
        });
        const saved = await registerMediaAction({ url: blob.url, width: size?.width ?? null, height: size?.height ?? null, caption: it.caption, altText: it.altText, publish });
        if (!saved.ok) throw new Error(saved.error);
        update(it.key, { status: "done", progress: 100 });
        ok++;
      } catch (err) {
        failed++;
        const message = err instanceof Error && err.message ? err.message : "Upload failed.";
        update(it.key, { status: "error", error: message.replace(/^Vercel Blob: /, "") });
      }
    }
    setBusy(false);
    setSummary(
      failed
        ? `${ok} uploaded, ${failed} failed. Fix or remove the failed ${failed === 1 ? "file" : "files"} and try again.`
        : `${ok} ${ok === 1 ? "file" : "files"} uploaded${publish ? " and published" : " (not published yet)"}.`,
    );
    if (ok) router.refresh();
    if (!failed) {
      setTimeout(() => setItems((cur) => cur.filter((i) => i.status !== "done")), 1200);
    }
  };

  const waiting = items.filter((i) => i.status !== "done").length;

  return (
    <div className="space-y-5 p-5 sm:p-6">
      {!enabled ? (
        <p className="rounded-xl border border-warning/25 bg-warning-soft px-4 py-3 text-sm text-warning">
          <span className="font-semibold">Media storage isn&apos;t connected.</span> Create a Vercel Blob store for this project and set <code>BLOB_READ_WRITE_TOKEN</code> on the server; uploads
          are switched off until then.
        </p>
      ) : null}

      <label
        htmlFor={inputId}
        onDragOver={(e) => {
          e.preventDefault();
          if (enabled) setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          if (enabled && !busy) add(e.dataTransfer.files);
        }}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors",
          drag ? "border-sun bg-sun-soft" : "border-line-strong bg-paper hover:border-sun/60",
          (!enabled || busy) && "pointer-events-none opacity-60",
        )}
      >
        <UploadCloud aria-hidden className="size-9 text-neon-ink" strokeWidth={1.6} />
        <span className="font-semibold text-ink">Choose photos and videos, or drop them here</span>
        <span className="text-xs text-muted">Photos: JPG, PNG, WebP or AVIF up to 15 MB · Videos: MP4 or WebM up to 200 MB · up to {MAX_FILES_PER_UPLOAD} files at a time</span>
        <input
          ref={input}
          id={inputId}
          type="file"
          multiple
          accept={ACCEPT_ATTRIBUTE}
          className="sr-only"
          disabled={!enabled || busy}
          data-testid="media-file-input"
          onChange={(e) => {
            if (e.target.files) add(e.target.files);
            e.target.value = "";
          }}
        />
      </label>

      {problems.length ? (
        <ul role="alert" className="space-y-1 rounded-xl border border-danger/25 bg-danger/5 px-4 py-3 text-sm text-danger">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : null}

      {items.length ? (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-label="Files to upload">
          {items.map((it) => (
            <li key={it.key} className={cn("overflow-hidden rounded-xl border bg-white", it.status === "error" ? "border-danger/50" : "border-line")} data-testid="media-pending">
              <div className="relative aspect-video bg-ink/90">
                {it.kind === "IMAGE" ? (
                  // eslint-disable-next-line @next/next/no-img-element -- local object URL preview
                  <img src={it.preview} alt="" className="size-full object-contain" />
                ) : (
                  <video src={it.preview} className="size-full object-contain" controls muted preload="metadata" />
                )}
                {it.status === "ready" || it.status === "error" ? (
                  <button type="button" onClick={() => remove(it.key)} disabled={busy} aria-label={`Remove ${it.file.name}`} className="absolute top-2 right-2 grid size-8 place-items-center rounded-full bg-white/90 text-ink shadow hover:bg-white">
                    <X aria-hidden className="size-4" />
                  </button>
                ) : null}
                {it.status === "uploading" || it.status === "done" ? (
                  <div className="absolute inset-x-0 bottom-0 h-1.5 bg-white/20" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={it.progress} aria-label={`Uploading ${it.file.name}`}>
                    <div className="h-full bg-neon transition-[width]" style={{ width: `${it.progress}%` }} />
                  </div>
                ) : null}
              </div>
              <div className="space-y-2.5 p-3">
                <p className="flex items-center gap-1.5 truncate text-xs text-muted">
                  {it.kind === "VIDEO" ? <Film aria-hidden className="size-3.5 shrink-0" /> : <ImageIcon aria-hidden className="size-3.5 shrink-0" />}
                  <span className="truncate">{it.file.name}</span> · {formatBytes(it.file.size)}
                </p>
                <Input aria-label={`Caption for ${it.file.name}`} placeholder="Caption (optional)" maxLength={MAX_CAPTION} value={it.caption} disabled={busy || it.status === "done"} onChange={(e) => update(it.key, { caption: e.target.value })} />
                {it.kind === "IMAGE" ? (
                  <Input aria-label={`Alternative text for ${it.file.name}`} placeholder="Alt text: what the photo shows" maxLength={MAX_ALT} value={it.altText} disabled={busy || it.status === "done"} onChange={(e) => update(it.key, { altText: e.target.value })} />
                ) : null}
                {it.status === "done" ? <p className="text-xs font-semibold text-success">Uploaded</p> : null}
                {it.status === "error" ? <p className="text-xs font-semibold text-danger">{it.error}</p> : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="flex flex-wrap items-center gap-4">
        <label className="inline-flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={publish} onChange={(e) => setPublish(e.target.checked)} disabled={busy} className="size-4 accent-[var(--color-sun)]" />
          Publish on the website straight away
        </label>
        <Button size="lg" onClick={start} disabled={!enabled || busy || waiting === 0} data-testid="media-upload-button">
          {busy ? <Spinner /> : <UploadCloud aria-hidden className="size-4" />} {busy ? "Uploading…" : waiting ? `Upload ${waiting} ${waiting === 1 ? "file" : "files"}` : "Upload"}
        </Button>
      </div>
      {summary ? (
        <p role="status" className="text-sm font-semibold text-ink">
          {summary}
        </p>
      ) : null}
    </div>
  );
}

export type AdminMediaItem = {
  id: string;
  kind: "IMAGE" | "VIDEO";
  url: string;
  contentType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  caption: string | null;
  altText: string | null;
  isPublished: boolean;
  createdAt: string;
};

/** Small form that posts one action with hidden fields and refreshes on success. */
function ActionButton({
  action,
  fields,
  label,
  icon,
  variant = "outline",
  disabled,
  iconOnly,
}: {
  action: (prev: ActionResult | null, fd: FormData) => Promise<ActionResult>;
  fields: Record<string, string>;
  label: string;
  icon: React.ReactNode;
  variant?: "outline" | "ghost" | "dark" | "primary";
  disabled?: boolean;
  /** Show only the icon (the label stays for screen readers). */
  iconOnly?: boolean;
}) {
  const [state, dispatch, pending] = useActionState(action, null);
  return (
    <form onSubmit={submitWithoutReset(dispatch)} className="contents">
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <Button type="submit" size="sm" variant={variant} disabled={disabled || pending} aria-label={label} title={state && !state.ok ? state.error : label}>
        {pending ? <Spinner /> : icon}
        <span className={iconOnly ? "sr-only" : "sr-only sm:not-sr-only"}>{label}</span>
      </Button>
    </form>
  );
}

/** Every uploaded item, in website order, with its actions. */
export function MediaLibrary({ items }: { items: AdminMediaItem[] }) {
  const [editing, setEditing] = useState<AdminMediaItem | null>(null);
  const [deleting, setDeleting] = useState<AdminMediaItem | null>(null);
  if (!items.length) return <p className="p-6 text-sm text-muted">Nothing uploaded yet. Upload photos or videos above; published items appear in the Gallery section of the website.</p>;
  return (
    <>
      <ol className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5 xl:grid-cols-3" data-testid="media-library">
        {items.map((m, i) => (
          <li key={m.id} className="flex flex-col overflow-hidden rounded-xl border border-line bg-white" data-testid="media-item">
            <div className="relative aspect-video bg-ink/90">
              {m.kind === "IMAGE" ? (
                // eslint-disable-next-line @next/next/no-img-element -- admin preview of the stored file
                <img src={m.url} alt={m.altText ?? m.caption ?? ""} loading="lazy" decoding="async" className="size-full object-contain" />
              ) : (
                <video src={m.url} className="size-full object-contain" controls preload="metadata" />
              )}
              <span className="absolute top-2 left-2 flex gap-1.5">
                <Badge tone="dark">
                  {i + 1}. {m.kind === "VIDEO" ? "Video" : "Photo"}
                </Badge>
                <Badge tone={m.isPublished ? "success" : "neutral"} className="bg-white">
                  {m.isPublished ? "Published" : "Hidden"}
                </Badge>
              </span>
            </div>
            <div className="flex flex-1 flex-col gap-2 p-3.5">
              <p className="line-clamp-2 text-sm font-semibold text-ink">{m.caption ?? <span className="font-normal text-subtle">No caption</span>}</p>
              {m.kind === "IMAGE" ? <p className="line-clamp-2 text-xs text-muted">Alt: {m.altText ?? <span className="text-warning">not set (the caption is used)</span>}</p> : null}
              <p className="text-xs text-subtle">
                {m.width && m.height ? `${m.width}×${m.height} · ` : ""}
                {formatBytes(m.sizeBytes)} · {formatDate(m.createdAt.slice(0, 10), "medium")}
              </p>
              <div className="mt-auto flex flex-wrap gap-1.5 pt-2">
                <ActionButton
                  action={setMediaPublishedAction}
                  fields={{ mediaId: m.id, published: m.isPublished ? "no" : "yes" }}
                  label={m.isPublished ? "Unpublish" : "Publish"}
                  icon={m.isPublished ? <EyeOff aria-hidden className="size-4" /> : <Eye aria-hidden className="size-4" />}
                  variant={m.isPublished ? "outline" : "primary"}
                />
                <Button size="sm" variant="dark" onClick={() => setEditing(m)}>
                  Edit
                </Button>
                <ActionButton action={moveMediaAction} fields={{ mediaId: m.id, direction: "up" }} label="Move earlier" icon={<ArrowUp aria-hidden className="size-4" />} variant="ghost" disabled={i === 0} iconOnly />
                <ActionButton
                  action={moveMediaAction}
                  fields={{ mediaId: m.id, direction: "down" }}
                  label="Move later"
                  icon={<ArrowDown aria-hidden className="size-4" />}
                  variant="ghost"
                  disabled={i === items.length - 1}
                  iconOnly
                />
                <Button size="sm" variant="ghost" className="ml-auto text-danger" onClick={() => setDeleting(m)} aria-label="Delete">
                  <Trash2 aria-hidden className="size-4" />
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ol>
      {editing ? <EditDialog item={editing} onClose={() => setEditing(null)} /> : null}
      {deleting ? <DeleteDialog item={deleting} onClose={() => setDeleting(null)} /> : null}
    </>
  );
}

function EditDialog({ item, onClose }: { item: AdminMediaItem; onClose: () => void }) {
  const [state, dispatch, pending] = useActionState(updateMediaAction, null);
  useEffect(() => {
    if (state?.ok) onClose();
  }, [state, onClose]);
  return (
    <Dialog open onClose={onClose} title={item.kind === "VIDEO" ? "Edit video" : "Edit photo"} dismissible={!pending}>
      <form onSubmit={submitWithoutReset(dispatch)} className="space-y-4" noValidate>
        <input type="hidden" name="mediaId" value={item.id} />
        <FormMessage state={state} />
        <Field id="media-caption" label="Caption" hint="Shown under the item on the website." error={fieldError(state, "caption")}>
          <Input id="media-caption" name="caption" maxLength={MAX_CAPTION} defaultValue={item.caption ?? ""} />
        </Field>
        {item.kind === "IMAGE" ? (
          <Field id="media-alt" label="Alternative text" hint="Describes the photo for people using screen readers, e.g. “Players on Badminton Court 1 at night”." error={fieldError(state, "altText")}>
            <Input id="media-alt" name="altText" maxLength={MAX_ALT} defaultValue={item.altText ?? ""} />
          </Field>
        ) : (
          <input type="hidden" name="altText" value={item.altText ?? ""} />
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? <Spinner /> : null} Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function DeleteDialog({ item, onClose }: { item: AdminMediaItem; onClose: () => void }) {
  const [state, dispatch, pending] = useActionState(deleteMediaAction, null);
  const [, startTransition] = useTransition();
  useEffect(() => {
    if (state?.ok) startTransition(onClose);
  }, [state, onClose]);
  return (
    <Dialog
      open
      onClose={onClose}
      title={item.kind === "VIDEO" ? "Delete video?" : "Delete photo?"}
      description="It is removed from the website and permanently deleted from media storage. This can't be undone."
      dismissible={!pending}
    >
      <form onSubmit={submitWithoutReset(dispatch)} className="space-y-4" noValidate>
        <input type="hidden" name="mediaId" value={item.id} />
        {state && !state.ok ? <p className="text-sm text-danger">{state.error}</p> : null}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" disabled={pending}>
            {pending ? <Spinner /> : null} Delete permanently
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
