"use client";

import type { Route } from "next";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import type { KnowledgeTreeMapData, KnowledgeTreeMapNode } from "@/lib/semantic-contract";

type View = { zoom: number; x: number; y: number };
type Point = { node: KnowledgeTreeMapNode; x: number; y: number; radius: number };
const INITIAL_VIEW: View = { zoom: 1, x: 0, y: 0 };

export function KnowledgeTreeMap({ selectedId, onSelect }: { selectedId: string; onSelect: (id: string) => void }) {
  const [data, setData] = useState<KnowledgeTreeMapData | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [view, setView] = useState<View>(INITIAL_VIEW);
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const points = useRef<Point[]>([]);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    async function load() {
      try {
        const response = await fetch("/api/knowledge-tree?map=1", { signal: controller.signal });
        const payload = await response.json();
        if (!response.ok) throw new Error("Unable to load the constellation map.");
        if (!controller.signal.aborted) setData(payload);
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Unable to load the constellation map.");
      }
    }
    void load();
    return () => controller.abort();
  }, [retry]);

  useEffect(() => {
    const element = canvas.current;
    if (!element || !data) return;
    const context = element.getContext("2d");
    if (!context) return;
    function draw() {
      const { width, height } = element!.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      element!.width = Math.round(width * ratio);
      element!.height = Math.round(height * ratio);
      context!.setTransform(ratio, 0, 0, ratio, 0, 0);
      context!.clearRect(0, 0, width, height);
      const extent = Math.min(width, height) * 0.43 * view.zoom;
      points.current = data!.nodes.map((node) => ({ node,
        x: width / 2 + node.x * extent + view.x,
        y: height / 2 - node.y * extent + view.y,
        radius: Math.min(16, (2 + Math.sqrt(node.verseCount) / 7) * Math.sqrt(view.zoom))
      }));
      const byId = new Map(points.current.map((point) => [point.node.id, point]));
      function line(from: Point, to: Point, color: string, width: number) {
        context!.beginPath(); context!.moveTo(from.x, from.y); context!.lineTo(to.x, to.y);
        context!.strokeStyle = color; context!.lineWidth = width; context!.stroke();
      }
      for (const point of points.current) {
        const parent = point.node.parentId ? byId.get(point.node.parentId) : null;
        if (parent) line(parent, point, `${point.node.color}26`, 0.8);
      }
      const focusId = hover?.id ?? selectedId;
      for (const edge of data!.bridges) {
        if (edge.source !== focusId) continue;
        const from = byId.get(edge.source), to = byId.get(edge.target);
        if (from && to) {
          context!.setLineDash([3, 4]); line(from, to, "#5c665c88", 1.3); context!.setLineDash([]);
        }
      }
      // Larger regions first; leaves remain visible and independently selectable.
      for (const point of [...points.current].sort((a, b) => a.node.level - b.node.level)) {
        context!.beginPath(); context!.arc(point.x, point.y, point.radius, 0, Math.PI * 2);
        context!.fillStyle = point.node.color; context!.globalAlpha = point.node.level === 1 ? 0.9 : 0.72;
        context!.fill(); context!.globalAlpha = 1;
        if (point.node.id === selectedId || point.node.id === hover?.id) {
          context!.beginPath(); context!.arc(point.x, point.y, point.radius + 3, 0, Math.PI * 2);
          context!.strokeStyle = "#1f2a1f"; context!.lineWidth = 2; context!.stroke();
        }
        if (point.node.level === 1) {
          context!.fillStyle = "#1f2a1f"; context!.font = "12px Georgia";
          context!.fillText(String(data!.roots.findIndex((root) => root.id === point.node.id) + 1), point.x + point.radius + 4, point.y + 4);
        }
      }
    }
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    return () => observer.disconnect();
  }, [data, view, selectedId, hover?.id]);

  function pointAt(x: number, y: number): Point | null {
    return points.current.filter((point) => Math.hypot(point.x - x, point.y - y) <= point.radius + 5)
      .sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0] ?? null;
  }
  const hovered = data?.nodes.find((node) => node.id === hover?.id);

  return <section className="knowledgeMap" aria-label="Neighborhood constellation map">
    <div className="mapToolbar" aria-label="Map zoom controls">
      <button type="button" aria-label="Zoom in" disabled={view.zoom >= 8} onClick={() => setView((current) => ({ ...current, zoom: Math.min(8, current.zoom * 1.5) }))}>+</button>
      <button type="button" aria-label="Zoom out" disabled={view.zoom <= 1} onClick={() => setView((current) => ({ ...current, zoom: Math.max(1, current.zoom / 1.5) }))}>−</button>
      <button type="button" onClick={() => setView(INITIAL_VIEW)}>Reset map</button>
      <span className="muted">Select a node · drag to pan</span>
    </div>
    {error ? <div role="alert"><p>{error}</p><button type="button" onClick={() => setRetry((value) => value + 1)}>Retry map</button></div> : null}
    {!data && !error ? <p role="status">Drawing 363 neighborhoods…</p> : null}
    {data ? <>
      <div className="mapSurface">
        <canvas ref={canvas} role="img" aria-label="363 semantic neighborhoods projected into two dimensions. Use the neighborhood links below for keyboard navigation."
          onPointerDown={(event) => { drag.current = { x: event.clientX, y: event.clientY, moved: false }; event.currentTarget.setPointerCapture(event.pointerId); }}
          onPointerMove={(event) => {
            const bounds = event.currentTarget.getBoundingClientRect();
            const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
            if (drag.current) {
              const dx = event.clientX - drag.current.x, dy = event.clientY - drag.current.y;
              if (drag.current.moved || Math.hypot(dx, dy) > 4) {
                drag.current = { x: event.clientX, y: event.clientY, moved: true };
                setView((current) => ({ ...current, x: current.x + dx, y: current.y + dy }));
                setHover(null);
                return;
              }
            }
            const point = pointAt(x, y);
            setHover(point ? { id: point.node.id, x: Math.min(x + 12, bounds.width - 210), y: Math.max(10, y - 70) } : null);
          }}
          onPointerUp={(event) => {
            if (drag.current && !drag.current.moved) {
              const bounds = event.currentTarget.getBoundingClientRect();
              const point = pointAt(event.clientX - bounds.left, event.clientY - bounds.top);
              if (point) onSelect(point.node.id);
            }
            drag.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onPointerCancel={() => { drag.current = null; setHover(null); }}
          onPointerLeave={() => setHover(null)} />
        {hovered && hover ? <div className="mapTooltip" role="tooltip" style={{ left: Math.max(8, hover.x), top: hover.y }}>
          <strong>{hovered.label}</strong><span>{hovered.verseCount.toLocaleString("en-US")} verses · {hovered.level === 1 ? "Region" : hovered.level === 2 ? "Neighborhood" : "Leaf cluster"}</span>
        </div> : null}
      </div>
      <p className="muted mapCaption">Node area reflects verse count. Dashed bridges show measured similarities for the hovered or selected node. This 2D PCA projection compresses 768 dimensions; visual distance is approximate.</p>
      <ul className="mapLegend" aria-label="Fourteen root regions">{data.roots.map((root, index) => <li key={root.id}>
        <button type="button" onClick={() => onSelect(root.id)}><span style={{ backgroundColor: root.color }} aria-hidden="true" />{index + 1}. {root.label}</button>
      </li>)}</ul>
      <details className="mapAccessibleList">
        <summary>Browse all 363 neighborhoods with the keyboard</summary>
        <ul>{data.nodes.map((node) => <li key={node.id} style={{ paddingInlineStart: (node.level - 1) * 14 }}>
          <Link href={`/explore?node=${node.id}&view=map` as Route} prefetch={false} aria-current={node.id === selectedId ? "true" : undefined}>
            {node.level === 1 ? "Region" : node.level === 2 ? "Neighborhood" : "Leaf"}: {node.label} · {node.verseCount.toLocaleString("en-US")} verses
          </Link>
        </li>)}</ul>
      </details>
    </> : null}
  </section>;
}
