export type EdgePoint = { x: number; y: number };

/** Widths are canvas units, so branches scale with their cards when zooming. */
export function structuralBranchWidths(depth = 1) {
  const level = Number.isFinite(depth) ? Math.max(1, Math.floor(depth)) : 1;
  const source = Math.max(1.2, 3.8 / Math.pow(level, 0.38));
  return { source, target: Math.max(0.9, source * 0.6) };
}

/** Offset both sides of the curve instead of pinching them through one control point. */
export function taperedBranchPath(
  source: EdgePoint,
  control: EdgePoint,
  target: EdgePoint,
  depth = 1,
): string | null {
  if (![source.x, source.y, control.x, control.y, target.x, target.y].every(Number.isFinite))
    return null;
  const dx = target.x - source.x;
  const dy = target.y - source.y;
  const length = Math.hypot(dx, dy);
  if (!Number.isFinite(length) || length < 0.001) return null;
  const chordNormal = { x: -dy / length, y: dx / length };
  const normal = (x: number, y: number): EdgePoint => {
    const size = Math.hypot(x, y);
    return size > 0.001 ? { x: -y / size, y: x / size } : chordNormal;
  };
  const startNormal = normal(control.x - source.x, control.y - source.y);
  const endNormal = normal(target.x - control.x, target.y - control.y);
  const widths = structuralBranchWidths(depth);
  // A pair of almost overlapping cards should not produce a wide triangular wedge.
  const start = Math.min(widths.source / 2, length * 0.12);
  const end = Math.min(widths.target / 2, length * 0.08);
  const middle = (start + end) / 2;
  const point = (p: EdgePoint, n: EdgePoint, width: number) =>
    `${Number((p.x + n.x * width).toFixed(4))} ${Number((p.y + n.y * width).toFixed(4))}`;
  return [
    `M ${point(source, startNormal, start)}`,
    `Q ${point(control, chordNormal, middle)} ${point(target, endNormal, end)}`,
    `L ${point(target, endNormal, -end)}`,
    `Q ${point(control, chordNormal, -middle)} ${point(source, startNormal, -start)} Z`,
  ].join(" ");
}
