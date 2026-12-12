import { useRef, useState, type RefObject } from "react";
import type { Layer, Point } from "./designBoard";

const centered = { x: 0, y: 0 };
const fit = { zoom: 1, pan: centered };
const limit = (zoom: number) => Math.max(0.5, Math.min(8, zoom));

function zoomAt(view: typeof fit, scale: number, anchor = centered) {
  const zoom = limit(scale);
  if (view.zoom === zoom) return view;
  const ratio = zoom / view.zoom;
  return {
    zoom,
    pan: {
      x: anchor.x + (view.pan.x - anchor.x) * ratio,
      y: anchor.y + (view.pan.y - anchor.y) * ratio,
    },
  };
}

function keepPageInReach(art: SVGSVGElement | null) {
  const parent = art?.parentElement;
  if (!art || !parent) return (view: typeof fit) => view;
  const width = parent.clientWidth,
    height = parent.clientHeight;
  const pageWidth = art.clientWidth,
    pageHeight = art.clientHeight;
  const bound = (value: number, size: number, page: number) => {
    const range = (size + page) / 2 - Math.min(80, size / 2, page / 2);
    return Math.max(-range, Math.min(range, value));
  };
  return ({ zoom, pan }: typeof fit) => ({
    zoom,
    pan: {
      x: bound(pan.x, width, pageWidth * zoom),
      y: bound(pan.y, height, pageHeight * zoom),
    },
  });
}

export function useDesignViewport(gesture: RefObject<unknown>) {
  const svg = useRef<SVGSVGElement>(null);
  const [view, setView] = useState(fit);
  const [hand, setHand] = useState(false);

  // React's passive wheel listener cannot stop a pinch from zooming the whole app.
  function connect(node: HTMLDivElement | null) {
    if (!node) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (gesture.current) return;
      const constrain = keepPageInReach(svg.current);
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? node.clientHeight : 1;
      const dx = e.deltaX * unit;
      const dy = e.deltaY * unit;
      if (e.ctrlKey || e.metaKey) {
        const rect = node.getBoundingClientRect();
        const anchor = {
          x: e.clientX - rect.left - rect.width / 2,
          y: e.clientY - rect.top - rect.height / 2,
        };
        const factor = Math.exp(Math.max(-0.4, Math.min(0.4, -dy * 0.008)));
        setView((v) => constrain(zoomAt(v, v.zoom * factor, anchor)));
      } else {
        const horizontal = e.shiftKey && !dx;
        setView((v) =>
          constrain({
            zoom: v.zoom,
            pan: { x: v.pan.x - (horizontal ? dy : dx), y: v.pan.y - (horizontal ? 0 : dy) },
          }),
        );
      }
    };
    const release = (e: Event) => {
      if (!(e instanceof KeyboardEvent) || e.code === "Space") setHand(false);
    };
    node.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("keyup", release, true);
    window.addEventListener("blur", release);
    return () => {
      node.removeEventListener("wheel", wheel);
      window.removeEventListener("keyup", release, true);
      window.removeEventListener("blur", release);
    };
  }

  function frameLayer(layer: Layer) {
    const art = svg.current;
    const parent = art?.parentElement;
    if (!art || !parent || !art.clientWidth || !art.clientHeight) return;
    const page = art.viewBox.baseVal;
    const unit = art.getBoundingClientRect().width / view.zoom / page.width;
    const zoom = limit(
      Math.min(
        (parent.clientWidth - 80) / (layer.w * unit),
        (parent.clientHeight - 150) / (layer.h * unit),
      ),
    );
    setView({
      zoom,
      pan: {
        x: ((page.width - layer.w - layer.x * 2) * unit * zoom) / 2,
        y: ((page.height - layer.h - layer.y * 2) * unit * zoom) / 2,
      },
    });
  }
  return {
    svg,
    connect,
    ...view,
    hand,
    setHand,
    frameLayer,
    setPan: (pan: Point) => setView(keepPageInReach(svg.current)({ zoom: view.zoom, pan })),
    resetView: () => setView(fit),
    stepZoom: (direction: 1 | -1) => {
      const constrain = keepPageInReach(svg.current);
      setView((v) => constrain(zoomAt(v, v.zoom + direction * (v.zoom > 2 ? 0.5 : 0.25))));
    },
  };
}
