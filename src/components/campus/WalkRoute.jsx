// The walking route of "Find your path" (src/campus/walk.js), drawn over the ground: a bright line with a casing, a ring
// at each end. WalkPins (below) adds the A and B pins over the start and the destination. When the route changes (another destination hovered or picked) the line
// draws itself from the start in a fraction of a second.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import { useModel } from './model.js';
import { ManagedLabel } from './labels.jsx';
import { targetAnchor } from '../../campus/walk.js';

const LIFT = 1.2;      // metres above the ground (clears paths, stair treads and lawns)
const SAMPLE = 2;      // metres between points that follow the ground
const DRAW_SECONDS = 0.35;
const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export const ROUTE_COLORS = {
  light: { line: '#1f6feb', casing: '#ffffff', start: '#ffffff', a: '#0f8a5f' },
  dark: { line: '#4da3ff', casing: '#0d1a2b', start: '#e6ece8', a: '#23a876' },
};

/** The route as 3D points following the ground; a flight of stairs is a straight slope from its foot to its head. */
function routePoints(m, points) {
  const out = [];
  for (let i = 0; i < points.length; i++) {
    const [x, z, kind] = points[i];
    if (i === 0) { out.push([x, m.heightAt(x, z) + LIFT, z]); continue; }
    const [px, pz] = points[i - 1];
    const n = kind === 'stairs' ? 1 : Math.max(1, Math.ceil(Math.hypot(x - px, z - pz) / SAMPLE));
    const h0 = m.heightAt(px, pz), h1 = m.heightAt(x, z);
    for (let k = 1; k <= n; k++) {
      const t = k / n, sx = px + (x - px) * t, sz = pz + (z - pz) * t;
      out.push([sx, (kind === 'stairs' ? h0 + (h1 - h0) * t : m.heightAt(sx, sz)) + LIFT, sz]);
    }
  }
  return out;
}

export default function WalkRoute({ route, theme }) {
  const m = useModel();
  const invalidate = useThree((s) => s.invalidate);
  const colors = ROUTE_COLORS[theme] ?? ROUTE_COLORS.light;
  const full = useMemo(() => (route ? routePoints(m, route.points) : null), [m, route]);

  // Draw-on animation: how much of the line is shown (0 to 1).
  const [shown, setShown] = useState(1);
  const anim = useRef(null);
  useEffect(() => {
    if (!full) return;
    if (reduceMotion()) { setShown(1); invalidate(); return; }
    anim.current = performance.now();
    setShown(0);
    invalidate();
  }, [full, invalidate]);
  useFrame(() => {
    if (anim.current == null) return;
    const k = Math.min(1, (performance.now() - anim.current) / (DRAW_SECONDS * 1000));
    setShown(k);
    if (k < 1) invalidate();
    else anim.current = null;
  });

  const visible = useMemo(() => {
    if (!full) return null;
    const count = Math.max(2, Math.ceil(full.length * (1 - (1 - shown) ** 2))); // ease out
    return full.slice(0, count);
  }, [full, shown]);

  if (!full || !visible) return null;
  const start = full[0], end = full[full.length - 1];
  return (
    <group>
      {/* Where a building or the hill hides the route, it still shows, faintly, through it. */}
      <Line points={visible} color={colors.line} lineWidth={4} transparent opacity={0.35} depthTest={false} depthWrite={false} renderOrder={4} />
      <Line points={visible} color={colors.casing} lineWidth={9} transparent opacity={0.9} depthWrite={false} renderOrder={5} />
      {/* (all three are "transparent" so they are drawn in this order, after the scene) */}
      <Line points={visible} color={colors.line} lineWidth={5} transparent depthWrite={false} renderOrder={6} />
      {/* Start: a ring on the ground. */}
      <mesh position={[start[0], start[1] - LIFT + 0.6, start[2]]} renderOrder={6}>
        <cylinderGeometry args={[2.4, 2.4, 0.5, 32]} />
        <meshBasicMaterial color={colors.a} />
      </mesh>
      <mesh position={[start[0], start[1] - LIFT + 0.9, start[2]]} renderOrder={7}>
        <cylinderGeometry args={[1.4, 1.4, 0.3, 32]} />
        <meshBasicMaterial color={colors.start} />
      </mesh>
      {/* End: the same ring, filled (the A and B pins float above both ends, see WalkPins). */}
      {shown >= 1 && (
        <mesh position={[end[0], end[1] - LIFT + 0.6, end[2]]} renderOrder={6}>
          <cylinderGeometry args={[2.4, 2.4, 0.5, 32]} />
          <meshBasicMaterial color={colors.line} />
        </mesh>
      )}
    </group>
  );
}

/** The A (start) and B (destination) pins, each with its name; either may be missing. Tapping one does nothing special. */
export function WalkPins({ from, to, name }) {
  const m = useModel();
  return [
    ['a', 'A', from],
    ['b', 'B', to],
  ].map(([key, letter, target]) =>
    target ? (
      <ManagedLabel key={key} position={targetAnchor(m, target)} pinned zIndexRange={[30, 26]}>
        <span className={`walk-pin ${key}`}>
          <span className="walk-pin-letter">{letter}</span>
          <span className="label-text">{name(target)}</span>
        </span>
      </ManagedLabel>
    ) : null
  );
}
