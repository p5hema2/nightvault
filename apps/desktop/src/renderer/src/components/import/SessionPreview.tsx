import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CardFile } from '@photo-culler/types';
import { previewOf, type CardSession, type PreviewTake } from '@photo-culler/image-utils/import';
import { extensionOf, isImageFile, isPlayableVideo } from '@photo-culler/image-utils/media';
import { useThumbnailWorker } from '../../hooks/useThumbnailWorker';
import { previewUrlFor } from '../../lib/app-url';
import { fitToBox, THUMB_MAX_EDGE } from '../../lib/thumbnail-geometry';
import {
  clockLabel,
  deviceLine,
  formatCount,
  lengthLabel,
  spanLabel,
} from '../../lib/import-format';

/**
 * A look into one session of the import view, to tell which event it belongs to: its videos with
 * their poster frames, its photos as thumbnails, its audio takes, each playable in the overlay.
 *
 * It only looks. The thumbnails come through `useThumbnailWorker` in its `lookOnly` mode, which
 * neither reads nor writes the disk cache — a `.photo-culler-thumbs/` would land on the card — and
 * every byte comes through what main holds to the last card read (`app://preview`,
 * `readPreviewThumbSource`). A thumbnail is asked for only while its tile is on screen, so a
 * session of a thousand photos opens at once and fills in as they arrive.
 *
 * What it changes is the import view's, never the card: each photo, video and take can be ticked
 * *Löschen* (Task-16), and is then planned like a file of a session sent to *Löschen* — never copied,
 * deleted from the card by *Originale löschen* only.
 */

/** A tile's square, in CSS pixels. */
const TILE = 148;

type Kind = 'photo' | 'video';

/** `5 Fotos`, `1 Video`. */
const countWord = (n: number, one: string, many: string): string =>
  `${formatCount(n)} ${n === 1 ? one : many}`;

/** Ticks files *Löschen*: whether a file is ticked, and ticking or unticking some. */
interface Marks {
  isMarked: (file: CardFile) => boolean;
  onMark: (files: readonly CardFile[], on: boolean) => void;
}

export function SessionPreview({
  session,
  isMarked,
  onMark,
  onClose,
}: Marks & {
  session: CardSession;
  onClose: () => void;
}): React.JSX.Element {
  const preview = useMemo(() => previewOf(session.files), [session]);
  const thumbs = useThumbnailWorker({ lookOnly: true });
  const [open, setOpen] = useState<{ kind: Kind; index: number } | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  // Focus moves in; the import view gives it back to *Vorschau* once this closes.
  useEffect(() => closeRef.current?.focus(), []);

  const list = (kind: Kind): CardFile[] => (kind === 'photo' ? preview.photos : preview.videos);
  const step = useCallback(
    (by: number) =>
      setOpen((o) => {
        if (!o || o.kind !== 'photo') return o;
        const index = o.index + by;
        return index >= 0 && index < preview.photos.length ? { ...o, index } : o;
      }),
    [preview],
  );

  // On the window and in the capture phase: before the import view's own Escape on the document,
  // which would close the view behind. ← and → only on a photo, a player seeks with them.
  const latest = useRef({ open, onClose, step });
  latest.current = { open, onClose, step };
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const { open: o, onClose: close, step: go } = latest.current;
      if (event.key === 'Escape') {
        if (o) setOpen(null);
        else close();
      } else if (o?.kind === 'photo' && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        go(event.key === 'ArrowLeft' ? -1 : 1);
      } else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Which tiles are on screen, by their index: what is on screen is decoded first.
  const seen = useRef(new Set<number>());
  const { updateVisibleRange } = thumbs;
  const onSeen = useCallback(
    (index: number, visible: boolean) => {
      if (visible) seen.current.add(index);
      else seen.current.delete(index);
      if (seen.current.size === 0) return;
      updateVisibleRange(Math.min(...seen.current), Math.max(...seen.current));
    },
    [updateVisibleRange],
  );

  const shown = open ? list(open.kind)[open.index] : undefined;
  /** The grid's scroller: what a tile is on screen in. */
  const [body, setBody] = useState<HTMLDivElement | null>(null);
  // Back in the grid, the focus is on the tile last shown large — stepped to, perhaps — and with
  // it the grid scrolls to that tile.
  const lastShown = useRef<string | null>(null);
  useEffect(() => {
    if (shown) lastShown.current = shown.path;
  }, [shown]);
  useEffect(() => {
    if (open || !body || !lastShown.current) return;
    for (const el of body.querySelectorAll<HTMLElement>('[data-path]')) {
      if (el.dataset.path === lastShown.current) {
        el.focus();
        break;
      }
    }
  }, [open, body]);
  const { photos, videos, takes } = preview;

  // Into the body, beside the import view, which is inert while this is open.
  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      data-testid="session-preview-backdrop"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Vorschau ${spanLabel(session.start, session.end)}`}
        className="flex flex-col w-full max-w-[1100px] h-full max-h-[900px] rounded-xl border border-gray-600 bg-gray-900 shadow-2xl text-gray-100 text-sm"
        data-testid="session-preview"
      >
        <div className="flex items-start gap-3 px-4 pt-3 pb-2 border-b border-gray-700">
          <div className="min-w-0 flex-1">
            <div className="font-semibold truncate" data-testid="session-preview-title">
              {spanLabel(session.start, session.end)}
            </div>
            <div className="text-xs text-gray-400 truncate">
              {deviceLine(session.files.map((f) => f.device)) || '–'}
            </div>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Vorschau schließen"
            title="Schließen (Esc)"
            className="w-8 h-8 flex-none rounded-md text-gray-300 hover:bg-gray-700"
            data-testid="session-preview-close"
          >
            ✕
          </button>
        </div>

        {open && shown && (
          <LargeView
            kind={open.kind}
            file={shown}
            isMarked={isMarked}
            onMark={onMark}
            index={open.index}
            count={list(open.kind).length}
            onStep={step}
            onBack={() => setOpen(null)}
          />
        )}
        {/* Hidden, not unmounted, under a large view: back in the grid, its scroll is where it was. */}
        <div
          ref={setBody}
          className={`flex-1 overflow-y-auto px-4 py-3 space-y-5 ${open && shown ? 'hidden' : ''}`}
          data-testid="session-preview-body"
        >
          {videos.length > 0 && (
            <Section title={countWord(videos.length, 'Video', 'Videos')}>
              <div className="flex flex-wrap gap-2">
                {videos.map((f, i) => (
                  <Tile
                    key={f.path}
                    file={f}
                    kind="video"
                    order={i}
                    root={body}
                    thumbs={thumbs}
                    onSeen={onSeen}
                    isMarked={isMarked}
                    onMark={onMark}
                    onOpen={() => setOpen({ kind: 'video', index: i })}
                  />
                ))}
              </div>
            </Section>
          )}
          {photos.length > 0 && (
            <Section title={countWord(photos.length, 'Foto', 'Fotos')}>
              <div className="flex flex-wrap gap-2">
                {photos.map((f, i) => (
                  <Tile
                    key={f.path}
                    file={f}
                    kind="photo"
                    order={videos.length + i}
                    root={body}
                    thumbs={thumbs}
                    onSeen={onSeen}
                    isMarked={isMarked}
                    onMark={onMark}
                    onOpen={() => setOpen({ kind: 'photo', index: i })}
                  />
                ))}
              </div>
            </Section>
          )}
          {takes.length > 0 && (
            <Section title={countWord(takes.length, 'Aufnahme', 'Aufnahmen')}>
              <div className="space-y-1.5">
                {takes.map((t) => (
                  <TakeRow key={t.play.path} take={t} isMarked={isMarked} onMark={onMark} />
                ))}
              </div>
            </Section>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">{title}</h3>
      {children}
    </section>
  );
}

/**
 * True while an element is within `root`'s scrolled view or 200 px of it, or always where there is
 * no IntersectionObserver. The root has to be the scroller itself: the margin widens the root only,
 * and the viewport's would be clipped by the scroller to nothing.
 */
function useOnScreen(
  ref: React.RefObject<HTMLElement | null>,
  root: HTMLElement | null,
  onChange: (visible: boolean) => void,
): boolean {
  const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined');
  const latest = useRef(onChange);
  latest.current = onChange;
  useEffect(() => {
    const el = ref.current;
    if (!el || !root || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        const on = entries.some((e) => e.isIntersecting);
        setVisible(on);
        latest.current(on);
      },
      { root, rootMargin: '200px 0px' },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      latest.current(false);
    };
  }, [ref, root]);
  return visible;
}

/**
 * The *Löschen* tick of a file or a take: a take's tracks are ticked as one. Struck through and red
 * once ticked; unticked, the files take their session's target back (the import view decides).
 */
function MarkBox({
  files,
  label,
  isMarked,
  onMark,
}: Marks & { files: readonly CardFile[]; label: string }): React.JSX.Element {
  const on = files.every(isMarked);
  return (
    <label
      className={`flex items-center gap-1 text-[11px] cursor-pointer ${on ? 'text-red-300' : 'text-gray-400'}`}
    >
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => onMark(files, e.target.checked)}
        className="w-3.5 h-3.5 accent-red-500"
        aria-label={`${label} löschen`}
        data-testid="preview-mark"
      />
      Löschen
    </label>
  );
}

function Tile({
  file,
  kind,
  order,
  root,
  thumbs,
  onSeen,
  isMarked,
  onMark,
  onOpen,
}: Marks & {
  file: CardFile;
  kind: Kind;
  /** Its place among every tile of the preview, in the grid's order: the thumbnail's priority. */
  order: number;
  root: HTMLElement | null;
  thumbs: ReturnType<typeof useThumbnailWorker>;
  onSeen: (order: number, visible: boolean) => void;
  onOpen: () => void;
}): React.JSX.Element {
  const ref = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const visible = useOnScreen(ref, root, (on) => onSeen(order, on));
  // A RAW, a HEIC or a container Chromium cannot demux: no picture to ask for.
  const drawable = kind === 'photo' ? isImageFile(file.name) : isPlayableVideo(file.name);
  // Only a tile on screen asks the cache: `getThumbnail` makes an entry recent, and a thousand
  // tiles asking on every render would make the eviction order the DOM order — the cache would
  // evict what is on screen and read it from the card again, round and round.
  const thumbnail = !drawable ? 'error' : visible ? thumbs.getThumbnail(file.path) : 'loading';
  const { requestThumbnail, cancelRequest } = thumbs;

  useEffect(() => {
    if (!visible || !drawable || thumbnail !== 'loading') return;
    requestThumbnail(file.path, '', THUMB_MAX_EDGE, order);
    // Scrolled past before its turn: not decoded at all.
    return () => cancelRequest(file.path);
  }, [visible, drawable, thumbnail, requestThumbnail, cancelRequest, file.path, order]);

  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || thumbnail === 'loading' || thumbnail === 'error') return;
    // A bitmap the cache has closed reports zero dimensions; drawing it would throw (CLAUDE.md,
    // "`drawImage` on an evicted ImageBitmap").
    if (thumbnail.width === 0 || thumbnail.height === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const size = fitToBox(thumbnail.width, thumbnail.height, (TILE - 8) * dpr);
    canvas.width = size.width;
    canvas.height = size.height;
    canvas.style.width = `${size.width / dpr}px`;
    canvas.style.height = `${size.height / dpr}px`;
    ctx.drawImage(thumbnail, 0, 0, size.width, size.height);
  }, [thumbnail, dpr]);

  const duration = Number(file.tags.Duration);
  // A playable container that still gave no frame is a broken file, as the culler's tile says.
  const broken = kind === 'video' && drawable && thumbnail === 'error';
  const marked = isMarked(file);
  const when = file.stamp ? clockLabel(file.stamp) : file.name;
  return (
    <div className="flex flex-col gap-0.5" style={{ width: TILE }} data-marked={marked}>
      <button
        ref={ref}
        type="button"
        onClick={onOpen}
        title={file.name}
        data-path={file.path}
        className="flex flex-col items-stretch gap-1 rounded-md p-0 border-0 bg-transparent text-left focus-visible:outline-2 focus-visible:outline-blue-400"
        style={{ width: TILE }}
        data-testid={`preview-${kind}`}
      >
        <div
          className={`relative flex items-center justify-center overflow-hidden rounded bg-gray-800 ${marked ? 'opacity-40 ring-2 ring-red-500' : ''}`}
          style={{ width: TILE, height: TILE }}
        >
          {thumbnail === 'loading' && (
            <div className="absolute inset-0 animate-pulse bg-gray-700" />
          )}
          {thumbnail === 'error' ? (
            <div className="flex flex-col items-center gap-1 text-gray-400">
              <span
                className={`font-mono text-[11px] uppercase tracking-wide ${broken ? 'text-red-400' : ''}`}
              >
                {extensionOf(file.name)}
              </span>
              {broken && <span className="text-[10px] text-red-400">nicht lesbar</span>}
            </div>
          ) : (
            <canvas ref={canvasRef} />
          )}
          {kind === 'video' && (
            <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 text-[10px] tabular-nums text-gray-100">
              ▶{Number.isFinite(duration) && duration > 0 ? ` ${lengthLabel(duration)}` : ''}
            </span>
          )}
        </div>
        <span
          className={`text-[11px] tabular-nums truncate ${marked ? 'line-through text-red-300' : 'text-gray-400'}`}
        >
          {when}
        </span>
      </button>
      <MarkBox files={[file]} label={`${when} ${file.name}`} isMarked={isMarked} onMark={onMark} />
    </div>
  );
}

function LargeView({
  kind,
  file,
  index,
  count,
  isMarked,
  onMark,
  onStep,
  onBack,
}: Marks & {
  kind: Kind;
  file: CardFile;
  index: number;
  count: number;
  onStep: (by: number) => void;
  onBack: () => void;
}): React.JSX.Element {
  const url = previewUrlFor(file.path);
  const pictured = kind === 'photo' ? isImageFile(file.name) : isPlayableVideo(file.name);
  // The tile that opened this is hidden now: the focus comes here instead of falling to the body.
  const backRef = useRef<HTMLButtonElement>(null);
  useEffect(() => backRef.current?.focus(), []);
  return (
    <div className="flex-1 min-h-0 flex flex-col" data-testid="session-preview-large">
      <div className="flex items-center gap-2 px-4 py-2 text-xs text-gray-300">
        <button
          ref={backRef}
          type="button"
          onClick={onBack}
          className="rounded-md px-2 py-1 bg-gray-700 hover:bg-gray-600"
          data-testid="session-preview-back"
        >
          ← Übersicht
        </button>
        <span className={`truncate ${isMarked(file) ? 'line-through text-red-300' : ''}`}>
          {file.stamp ? `${clockLabel(file.stamp)} · ` : ''}
          {file.name}
        </span>
        <MarkBox files={[file]} label={file.name} isMarked={isMarked} onMark={onMark} />
        <span className="ml-auto tabular-nums text-gray-400">
          {index + 1} / {count}
        </span>
      </div>
      <div className="relative flex-1 min-h-0 flex items-center justify-center bg-black/40 px-12 pb-3">
        {!pictured ? (
          <div className="text-gray-400">
            {kind === 'photo'
              ? `Keine Vorschau für .${extensionOf(file.name)}`
              : `.${extensionOf(file.name)} kann hier nicht abgespielt werden`}
          </div>
        ) : kind === 'photo' ? (
          <img
            key={file.path}
            src={url}
            alt={file.name}
            className="max-w-full max-h-full object-contain"
            data-testid="session-preview-photo"
          />
        ) : (
          <video
            key={file.path}
            src={url}
            controls
            autoPlay
            className="max-w-full max-h-full"
            data-testid="session-preview-video"
          />
        )}
        {kind === 'photo' && (
          <>
            <StepButton label="Vorheriges Foto" disabled={index === 0} onClick={() => onStep(-1)}>
              ‹
            </StepButton>
            <StepButton
              label="Nächstes Foto"
              disabled={index === count - 1}
              onClick={() => onStep(1)}
              right
            >
              ›
            </StepButton>
          </>
        )}
      </div>
    </div>
  );
}

function StepButton({
  label,
  disabled,
  onClick,
  right,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  right?: boolean;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`absolute top-1/2 -translate-y-1/2 ${right ? 'right-2' : 'left-2'} w-9 h-14 rounded-md bg-gray-800/80 text-2xl text-gray-100 hover:bg-gray-700 disabled:opacity-30`}
    >
      {children}
    </button>
  );
}

/** A take: its start, its length, its tracks, and a player that seeks without loading the file. */
function TakeRow({ take, isMarked, onMark }: Marks & { take: PreviewTake }): React.JSX.Element {
  const [length, setLength] = useState(take.duration);
  const marked = take.tracks.every(isMarked);
  return (
    <div
      className={`flex items-center gap-3 rounded-md bg-gray-800 px-3 py-1.5 ${marked ? 'line-through text-red-300 ring-1 ring-red-500/60' : ''}`}
      data-testid="preview-take"
      data-marked={marked}
    >
      <span className="w-16 flex-none tabular-nums">
        {take.start ? clockLabel(take.start) : '–'}
      </span>
      <span className="w-16 flex-none tabular-nums text-gray-400">
        {length !== null ? lengthLabel(length) : '–'}
      </span>
      <span
        className="min-w-0 flex-1 truncate text-xs text-gray-400"
        title={take.tracks.map((t) => t.name).join('\n')}
      >
        {take.play.name}
        {take.tracks.length > 1 ? ` · ${take.tracks.length} Spuren` : ''}
      </span>
      <audio
        src={previewUrlFor(take.play.path)}
        controls
        preload="none"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (length === null && Number.isFinite(d) && d > 0) setLength(d);
        }}
        className="h-8 w-[320px] flex-none"
        data-testid="preview-take-player"
      />
      <MarkBox
        files={take.tracks}
        label={`Aufnahme ${take.play.name}`}
        isMarked={isMarked}
        onMark={onMark}
      />
    </div>
  );
}
