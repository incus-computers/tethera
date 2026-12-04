"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import styles from "./PromotionsWorkspace.module.css";

type Point = { x: number; y: number };
type DragPreview = {
  id: string;
  point: Point;
  offset: Point;
  width: number;
  columnWidths: number[];
  root: Element;
};

export function useAnimatedRowReorder<Container extends HTMLElement>({
  ids, rowAttribute, disabled, onReorder,
}: {
  ids: string[];
  rowAttribute: "data-homepage-section" | "data-banner-id" | "data-brand-logo-id";
  disabled: boolean;
  onReorder: (nextIds: string[], moved: { id: string; index: number }) => void;
}) {
  const list = useRef<Container>(null);
  const drag = useRef<DragPreview | null>(null);
  const [preview, setPreview] = useState<DragPreview | null>(null);
  const [boundary, setBoundary] = useState<number | null>(null);
  const pending = useRef<{
    order: string;
    positions: Map<string, Point>;
    handle: HTMLButtonElement;
  } | null>(null);
  const rowSelector = `[${rowAttribute}]`;
  const order = JSON.stringify(ids);
  const draggingId = preview?.id;

  const findDropBoundary = useCallback((point: Point): number | null => {
    const hit = document.elementFromPoint(point.x, point.y);
    const gap = hit?.closest<HTMLElement>("[data-reorder-gap]");
    if (gap && list.current?.contains(gap)) return Number(gap.dataset.reorderGap);
    const row = hit?.closest<HTMLElement>(rowSelector);
    if (!row || !list.current?.contains(row)) return null;
    const bounds = row.getBoundingClientRect();
    return Number(row.dataset.reorderIndex) + Number(point.y >= bounds.top + bounds.height / 2);
  }, [rowSelector]);

  useLayoutEffect(() => {
    const movement = pending.current;
    if (!movement || movement.order !== order) return;
    pending.current = null;
    if (document.activeElement === document.body) movement.handle.focus({ preventScroll: true });
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    list.current?.querySelectorAll<HTMLElement>(rowSelector).forEach(row => {
      const previous = movement.positions.get(row.getAttribute(rowAttribute) ?? "");
      if (!previous) return;
      const { x, y } = row.getBoundingClientRect();
      if (previous.x === x && previous.y === y) return;
      row.animate([
        { transform: `translate(${previous.x - x}px, ${previous.y - y}px)` },
        { transform: "translate(0, 0)" },
      ], { duration: 210, easing: "cubic-bezier(.2,.75,.25,1)" });
    });
  }, [order, rowSelector, rowAttribute]);

  useEffect(() => {
    if (!draggingId) return;
    let frame: number;
    function scrollAtEdge() {
      const point = drag.current?.point;
      if (!point) return;
      const speed = point.y < 80 ? -12 : point.y > window.innerHeight - 64 ? 12 : 0;
      if (speed) {
        const previousY = window.scrollY;
        window.scrollBy(0, speed);
        if (window.scrollY !== previousY) setBoundary(findDropBoundary(point));
      }
      frame = requestAnimationFrame(scrollAtEdge);
    }
    frame = requestAnimationFrame(scrollAtEdge);
    return () => cancelAnimationFrame(frame);
  }, [draggingId, findDropBoundary]);

  function move(id: string, destination: number, handle: HTMLButtonElement, floating?: Point) {
    if (disabled) return;
    const oldIndex = ids.indexOf(id);
    if (oldIndex < 0 || destination < 0 || destination > ids.length) return;
    const index = destination - Number(destination > oldIndex);
    if (index === oldIndex) return;
    const next = ids.filter(item => item !== id);
    next.splice(index, 0, id);

    const positions = new Map<string, Point>();
    list.current?.querySelectorAll<HTMLElement>(rowSelector).forEach(row => {
      const { x, y } = row.getBoundingClientRect();
      positions.set(row.getAttribute(rowAttribute) ?? "", { x, y });
    });
    if (floating) positions.set(id, floating);
    pending.current = { order: JSON.stringify(next), positions, handle };
    onReorder(next, { id, index });
  }

  function start(event: PointerEvent<HTMLButtonElement>, id: string) {
    if (disabled || !event.isPrimary || event.button !== 0) return;
    const row = event.currentTarget.closest<HTMLElement>(rowSelector);
    if (!row) return;
    const rect = row.getBoundingClientRect();
    const point = { x: event.clientX, y: event.clientY };
    const next = {
      id, point, offset: { x: point.x - rect.x, y: point.y - rect.y }, width: rect.width,
      columnWidths: row instanceof HTMLTableRowElement
        ? Array.from(row.cells, cell => cell.getBoundingClientRect().width)
        : [],
      root: row.closest("[data-admin-theme]") ?? document.body,
    };
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = next;
    setPreview(next);
  }

  function end() {
    drag.current = null;
    setPreview(null);
    setBoundary(null);
  }

  function handle(id: string) {
    return {
      onPointerDown: (event: PointerEvent<HTMLButtonElement>) => start(event, id),
      onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
        if (!drag.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const point = { x: event.clientX, y: event.clientY };
        const next = { ...drag.current, point };
        drag.current = next;
        setPreview(next);
        setBoundary(findDropBoundary(point));
      },
      onLostPointerCapture: end,
      onPointerUp: (event: PointerEvent<HTMLButtonElement>) => {
        const active = drag.current;
        if (!active || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const point = { x: event.clientX, y: event.clientY };
        const destination = findDropBoundary(point);
        end();
        if (destination !== null) move(id, destination, event.currentTarget,
          { x: point.x - active.offset.x, y: point.y - active.offset.y });
      },
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        if (event.key === "Escape" && drag.current) {
          event.preventDefault();
          end();
        }
        if (drag.current || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
        event.preventDefault();
        const index = ids.indexOf(id);
        move(id, index + (event.key === "ArrowDown" ? 2 : -1), event.currentTarget);
      },
    };
  }

  const draggingIndex = draggingId ? ids.indexOf(draggingId) : -1;
  const openGap = draggingIndex >= 0 && boundary !== draggingIndex && boundary !== draggingIndex + 1
    ? boundary : null;
  return {
    list, preview, handle, openGap,
    rowState: (id: string, index: number) => ({
      "data-dragging": draggingId === id || undefined,
      "data-reorder-index": index,
    }),
  };
}

export function ReorderGap({ index, open }: { index: number; open: boolean }) {
  return <div aria-hidden="true" className={styles.reorderGap} data-reorder-gap={index} data-open={open || undefined} />;
}

export function FloatingReorderRow({ preview, children }: { preview: DragPreview; children: ReactNode }) {
  return createPortal(
    <div aria-hidden="true" className={`${styles.workspace} ${styles.dragPreview}`}
      style={{ width: preview.width,
        transform: `translate3d(${preview.point.x - preview.offset.x}px, ${preview.point.y - preview.offset.y}px, 0)` }}>
      <div className={styles.liftedRow}>{children}</div>
    </div>,
    preview.root,
  );
}
