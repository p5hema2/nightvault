import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Dragging a session onto an event: Pointer Events, not HTML5 `draggable`, so a pen and a touch
 * screen drag too. The mouse starts after 5 px, a touch after holding 320 ms, so a swipe still
 * scrolls. The drop target is whatever `[data-drop]` lies under the pointer when it is let go.
 * While dragging, the page scrolls on its own near the top and bottom edge.
 */

export interface DragState {
  /** The session's key. */
  session: string;
  x: number;
  y: number;
  /** The `data-drop` under the pointer, once it has travelled far enough to mean one. */
  over: string | null;
  /** The centre of the session's port, where the rubber band starts; null when not measured. */
  sx: number | null;
  sy: number | null;
}

interface Pointer {
  id: number;
  session: string;
  touch: boolean;
  x0: number;
  y0: number;
  x: number;
  y: number;
  active: boolean;
  /** Past 14 px since the drag began: a target counts from then on, not on a twitch. */
  travelled: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  edgeSince: number;
}

const MOUSE_START_PX = 5;
const TOUCH_HOLD_MS = 320;
const TOUCH_SLOP_PX = 8;
const TRAVEL_PX = 14;
const EDGE_PX = 56;
const EDGE_DELAY_MS = 250;

/** The `data-drop` of the element under a point. */
export function dropAt(x: number, y: number): string | null {
  const hit = document.elementFromPoint?.(x, y) ?? null;
  return hit?.closest('[data-drop]')?.getAttribute('data-drop') ?? null;
}

export function useSessionDrag({
  scroller,
  topEdge,
  portOf,
  onDrop,
}: {
  /** The page's one scroller. */
  scroller: () => HTMLElement | null;
  /** The bottom of the sticky band: the scroller's visible top. */
  topEdge: () => number;
  portOf: (session: string) => HTMLElement | null;
  /** Called on release with the target under the pointer, or null for none. */
  onDrop: (session: string, target: string | null) => void;
}): {
  drag: DragState | null;
  onPointerDown: (event: React.PointerEvent, session: string) => void;
  /** A click within this many ms of a drop belongs to the drop, not to what lies under it. */
  justDropped: () => boolean;
} {
  const [drag, setDrag] = useState<DragState | null>(null);
  const pointer = useRef<Pointer | null>(null);
  const raf = useRef(0);
  const droppedAt = useRef(0);
  const latest = useRef({ scroller, topEdge, portOf, onDrop });
  latest.current = { scroller, topEdge, portOf, onDrop };

  const frame = useCallback(() => {
    const p = pointer.current;
    if (!p?.active) {
      raf.current = 0;
      return;
    }
    const el = latest.current.scroller();
    if (el) {
      const r = el.getBoundingClientRect();
      const top = latest.current.topEdge();
      const d =
        p.y < top + EDGE_PX
          ? p.y - top - EDGE_PX
          : p.y > r.bottom - EDGE_PX
            ? p.y - r.bottom + EDGE_PX
            : 0;
      const now = performance.now();
      if (!d) p.edgeSince = 0;
      else if (!p.edgeSince) p.edgeSince = now;
      else if (now - p.edgeSince > EDGE_DELAY_MS) {
        // Slow at the inner seam, fast at the very edge.
        const k = Math.min(1, Math.abs(d) / EDGE_PX);
        el.scrollTop += Math.sign(d) * Math.max(1, Math.round(20 * k * k));
      }
    }
    const port = latest.current.portOf(p.session)?.getBoundingClientRect() ?? null;
    const next: DragState = {
      session: p.session,
      x: p.x,
      y: p.y,
      over: p.travelled ? dropAt(p.x, p.y) : null,
      sx: port ? Math.round(port.left + port.width / 2) : null,
      sy: port ? Math.round(port.top + port.height / 2) : null,
    };
    setDrag((prev) =>
      prev &&
      prev.x === next.x &&
      prev.y === next.y &&
      prev.over === next.over &&
      prev.sx === next.sx &&
      prev.sy === next.sy
        ? prev
        : next,
    );
    raf.current = requestAnimationFrame(frame);
  }, []);

  const end = useCallback((): Pointer | null => {
    const p = pointer.current;
    pointer.current = null;
    if (!p) return null;
    if (p.timer) clearTimeout(p.timer);
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = 0;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    return p;
    // The listeners are stable: declared below with useCallback and [] deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const begin = useCallback(() => {
    const p = pointer.current;
    if (!p) return;
    p.active = true;
    p.timer = null;
    p.x0 = p.x;
    p.y0 = p.y;
    setDrag({ session: p.session, x: p.x, y: p.y, over: null, sx: null, sy: null });
    if (!raf.current) raf.current = requestAnimationFrame(frame);
  }, [frame]);

  const onMove = useCallback(
    (e: PointerEvent) => {
      const p = pointer.current;
      if (!p || e.pointerId !== p.id) return;
      p.x = e.clientX;
      p.y = e.clientY;
      const moved = Math.hypot(p.x - p.x0, p.y - p.y0);
      if (!p.active) {
        if (p.touch) {
          if (moved > TOUCH_SLOP_PX) end();
          return;
        }
        if (moved >= MOUSE_START_PX) begin();
        return;
      }
      if (moved > TRAVEL_PX) p.travelled = true;
    },
    [begin, end],
  );

  const onUp = useCallback(
    (e: PointerEvent) => {
      const p = pointer.current;
      if (!p || e.pointerId !== p.id) return;
      p.x = e.clientX;
      p.y = e.clientY;
      if (Math.hypot(p.x - p.x0, p.y - p.y0) > TRAVEL_PX) p.travelled = true;
      const target = p.active && p.travelled ? dropAt(p.x, p.y) : null;
      end();
      if (!p.active) return;
      droppedAt.current = Date.now();
      setDrag(null);
      latest.current.onDrop(p.session, target);
    },
    [end],
  );

  const onCancel = useCallback(
    (e: PointerEvent) => {
      if (!pointer.current || e.pointerId !== pointer.current.id) return;
      const p = end();
      if (p?.active) setDrag(null);
    },
    [end],
  );

  // A touch drag must not scroll the page; React's touch listeners are passive.
  useEffect(() => {
    const block = (e: TouchEvent): void => {
      if (pointer.current?.active && e.cancelable) e.preventDefault();
    };
    window.addEventListener('touchmove', block, { passive: false });
    return () => {
      window.removeEventListener('touchmove', block);
      end();
    };
  }, [end]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent, session: string) => {
      if (pointer.current) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if ((e.target as Element).closest?.('button, input, label, a')) return;
      const touch = e.pointerType === 'touch';
      const p: Pointer = {
        id: e.pointerId,
        session,
        touch,
        x0: e.clientX,
        y0: e.clientY,
        x: e.clientX,
        y: e.clientY,
        active: false,
        travelled: false,
        timer: null,
        edgeSince: 0,
      };
      pointer.current = p;
      // No text selection while dragging with a mouse.
      if (!touch) e.preventDefault();
      else p.timer = setTimeout(() => pointer.current === p && begin(), TOUCH_HOLD_MS);
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    },
    [begin, onMove, onUp, onCancel],
  );

  return { drag, onPointerDown, justDropped: () => Date.now() - droppedAt.current < 400 };
}
