// Walking routes ("Find your path"): the shortest walk between two spots on a campus.
//
// The walking network is built from the campus model, so every campus gets it for free:
//   - its PATHS, STAIRS and roads (OpenStreetMap streets and the hand-drawn DRIVES) are the lines people walk along;
//   - short straight "open ground" links join lines that nearly touch, or run side by side across a plaza or a lawn. A link is
//     only made where it doesn't cross a building, the campus wall (CAMPUS_OUTLINE, where the campus has one) or ground that
//     is too steep to walk (a terrace drop), and it counts as longer than it is, so routes keep to the paths where they can.
// Spots you can walk from or to ("targets"): the gates, the buildings (to their entrance if the model gives one, else to the
// nearest side) and every other place with a spot on the map (a hangout, a parking lot, an office: its building).
//
// Every function takes the campus model `m` first (see src/campus/index.js). Coordinates: metres, x = east, z = south.
import { centroid, insidePolygon } from './geometry.js';
import { placeFocus } from './pins.js';
import { buildingTop } from './details.js';

const STEP = 6;        // lines are cut into pieces at most this long, so links can join them anywhere
const MERGE = 2;       // points closer than this are one junction
const LINK = 30;       // longest open-ground link
const LINKS_PER_NODE = 5;
const MAX_GRADE = 0.3; // steepest open ground (rise over run) a link may cross
const COST = { path: 1, stairs: 1.15, street: 1.15, open: 1.6 }; // how much each metre "counts" when choosing the route
const WALK_SPEED = 1.3;  // m/s on the flat
const CLIMB_SECONDS = 4; // extra seconds per metre climbed

// ── Small geometry helpers ──
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
function cross(ax, az, bx, bz, cx, cz, dx, dz) {
  // do segments AB and CD cross (strictly)?
  const d1 = (dx - cx) * (az - cz) - (dz - cz) * (ax - cx);
  const d2 = (dx - cx) * (bz - cz) - (dz - cz) * (bx - cx);
  const d3 = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
  const d4 = (bx - ax) * (dz - az) - (bz - az) * (dx - ax);
  return d1 * d2 < 0 && d3 * d4 < 0;
}
const crossesRing = (ring, a, b) =>
  ring.some((p, i) => {
    const q = ring[(i + 1) % ring.length];
    return cross(a[0], a[1], b[0], b[1], p[0], p[1], q[0], q[1]);
  });

/** Points every `step` metres (at most) along a line, ends included. */
function densify(points, step) {
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1], [bx, bz] = points[i];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
    for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
  }
  return out;
}

// ── Obstacles: building footprints (parts that stand on the ground) ──
function buildObstacles(m) {
  return m.BUILDINGS.flatMap((b) =>
    b.parts
      .filter((p) => p.base !== 'top')
      .map((p) => {
        const xs = p.footprint.map((q) => q[0]), zs = p.footprint.map((q) => q[1]);
        return { building: b.id, ring: p.footprint, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
      })
  );
}
const insideAny = (obstacles, [x, z]) => obstacles.find((o) => x >= o.minX && x <= o.maxX && z >= o.minZ && z <= o.maxZ && insidePolygon(o.ring, x, z));
function blocked(obstacles, a, b) {
  const minX = Math.min(a[0], b[0]), maxX = Math.max(a[0], b[0]), minZ = Math.min(a[1], b[1]), maxZ = Math.max(a[1], b[1]);
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  return obstacles.some(
    (o) => o.maxX >= minX && o.minX <= maxX && o.maxZ >= minZ && o.minZ <= maxZ && (insidePolygon(o.ring, mid[0], mid[1]) || crossesRing(o.ring, a, b))
  );
}

/** Is the ground between a and b gentle enough to walk straight across? */
function walkable(m, a, b) {
  const len = dist(a, b), n = Math.max(1, Math.ceil(len / 3));
  let prev = m.heightAt(a[0], a[1]);
  for (let k = 1; k <= n; k++) {
    const h = m.heightAt(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n);
    if (Math.abs(h - prev) / (len / n) > MAX_GRADE) return false;
    prev = h;
  }
  return true;
}

// ── The network ──
function buildGraph(m) {
  const nodes = []; // [x, z]
  const adj = [];   // adj[i] = [{ to, len, cost, kind }]
  const grid = new Map(); // spatial hash, cells of LINK metres
  const cellKey = (x, z) => `${Math.floor(x / LINK)},${Math.floor(z / LINK)}`;
  const near = (x, z, r) => {
    const out = [];
    const cx = Math.floor(x / LINK), cz = Math.floor(z / LINK), span = Math.ceil(r / LINK);
    for (let i = -span; i <= span; i++) for (let j = -span; j <= span; j++) for (const id of grid.get(`${cx + i},${cz + j}`) ?? []) if (dist(nodes[id], [x, z]) <= r) out.push(id);
    return out;
  };
  const addNode = (x, z) => {
    const close = near(x, z, MERGE);
    if (close.length) return close.reduce((best, id) => (dist(nodes[id], [x, z]) < dist(nodes[best], [x, z]) ? id : best));
    const id = nodes.push([x, z]) - 1;
    adj.push([]);
    const key = cellKey(x, z);
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(id);
    return id;
  };
  const linked = (a, b) => adj[a].some((e) => e.to === b);
  const addEdge = (a, b, kind) => {
    if (a === b || linked(a, b)) return;
    const len = dist(nodes[a], nodes[b]);
    adj[a].push({ to: b, len, cost: len * COST[kind], kind });
    adj[b].push({ to: a, len, cost: len * COST[kind], kind });
  };

  const { minX, maxX, minZ, maxZ } = m.BOUNDS;
  const inBounds = ([x, z]) => x >= minX && x <= maxX && z >= minZ && z <= maxZ;
  const addLine = (points, kind) => {
    const ids = densify(points, STEP).filter(inBounds).map(([x, z]) => addNode(x, z));
    for (let i = 1; i < ids.length; i++) addEdge(ids[i - 1], ids[i], kind);
  };
  for (const p of m.PATHS ?? []) addLine(p.points, 'path');
  for (const s of [...(m.osm?.streets ?? []), ...(m.DRIVES ?? [])]) addLine(s.points, 'street');
  for (const st of m.STAIRS ?? []) addEdge(addNode(...st.from), addNode(...st.to), 'stairs'); // a flight is walked end to end

  const obstacles = buildObstacles(m);
  const wall = m.CAMPUS_OUTLINE?.length ? m.CAMPUS_OUTLINE : null;
  const gates = (m.GATES ?? []).map((g) => g.position);
  const nearGate = (p) => gates.some((g) => dist(g, p) < 12);
  /** Is the straight line from a to b clear of buildings and of the campus wall (gates excepted)? */
  const clear = (a, b) => !blocked(obstacles, a, b) && (!wall || nearGate(a) || nearGate(b) || !crossesRing(wall, a, b));
  /** Can someone walk straight from a to b, off the paths? */
  const openLink = (a, b) => clear(a, b) && walkable(m, a, b);

  // Open-ground links: each junction to its few nearest neighbours on other stretches of line.
  const lineCount = nodes.length;
  for (let a = 0; a < lineCount; a++) {
    const [x, z] = nodes[a];
    const candidates = near(x, z, LINK)
      .filter((b) => b !== a && !linked(a, b))
      .sort((p, q) => dist(nodes[p], nodes[a]) - dist(nodes[q], nodes[a]));
    let made = 0;
    for (const b of candidates) {
      if (made >= LINKS_PER_NODE) break;
      // skip a neighbour already reachable in two short steps (the same line, a few metres on)
      if (adj[a].some((e) => e.to === b || adj[e.to].some((f) => f.to === b))) continue;
      if (openLink(nodes[a], nodes[b])) {
        addEdge(a, b, 'open');
        made++;
      }
    }
  }
  return { nodes, adj, near, obstacles, wall, clear };
}

const graphs = new WeakMap();
/** The walking network of a campus (built the first time it is asked for). */
export function walkGraph(m) {
  if (!graphs.has(m)) graphs.set(m, buildGraph(m));
  return graphs.get(m);
}

// ── Targets ──

/** The spots a route can start or end at: gates, buildings and the other places with a spot on the map. */
export function walkTargets(m, places) {
  const buildingIds = new Set(m.BUILDINGS.map((b) => b.id));
  const gates = (m.GATES ?? []).map((g) => ({ id: `gate:${g.id}`, kind: 'gate', name: g.name, point: g.position }));
  const buildings = places
    .filter((p) => buildingIds.has(p.id))
    .map((p) => ({ id: p.id, kind: 'building', name: p.name, place: p, building: p.id }));
  const others = places
    .filter((p) => !buildingIds.has(p.id))
    .map((p) => {
      if (p.building && buildingIds.has(p.building)) return { id: p.id, kind: 'place', name: p.name, place: p, building: p.building };
      const spot = parkingSpot(m, p) ?? placeFocus(m, p);
      return spot ? { id: p.id, kind: 'place', name: p.name, place: p, point: spot } : null;
    })
    .filter(Boolean);
  return [...gates, ...buildings, ...others];
}

/** A parking lot: the point of its outline nearest the middle (the badge may float off the lot). */
function parkingSpot(m, place) {
  const lot = (m.PARKING ?? []).find((l) => l.placeId === place.id);
  return lot ? centroid(lot.area) : null;
}

/** Points just outside a building where a walk can begin or end: its entrance, or every few metres round its sides. */
function doorsOf(m, g, buildingId) {
  const b = m.BUILDINGS.find((x) => x.id === buildingId);
  if (!b) return [];
  const centre = centroid(b.parts.flatMap((p) => p.footprint));
  const out = (p, by = 1.5) => {
    const d = dist(centre, p) || 1;
    return [p[0] + ((p[0] - centre[0]) / d) * by, p[1] + ((p[1] - centre[1]) / d) * by];
  };
  if (b.entrance) return [out(b.entrance)];
  const ring = b.parts.filter((p) => p.base !== 'top').flatMap((p) => densify([...p.footprint, p.footprint[0]], 8));
  // A building inside the campus is entered from the campus, not from the street behind its wall.
  const inCampus = (p) => !g.wall || insidePolygon(g.wall, p[0], p[1]);
  const sameSide = inCampus(centre) ? inCampus : () => true;
  const spots = ring.map((p) => out(p)).filter((p) => !insideAny(g.obstacles, p));
  return spots.some(sameSide) ? spots.filter(sameSide) : spots;
}

/** The ground point [x, z] of a target: a building's middle, or the spot itself (the camera looks here). */
export function targetCentre(m, target) {
  if (!target.building) return target.point;
  const b = m.BUILDINGS.find((x) => x.id === target.building);
  return centroid(b.parts.flatMap((p) => p.footprint));
}

/** Where the A or B pin of a target floats: above its building's roof, or a few metres above the spot. */
export function targetAnchor(m, target) {
  const [x, z] = targetCentre(m, target);
  if (target.building) return [x, buildingTop(m, m.BUILDINGS.find((b) => b.id === target.building)) + 8, z];
  return [x, m.heightAt(x, z) + 6, z];
}

/** Where a target joins the network (worked out once per target): [{ node, point, cost }], `point` being the spot on the map
 *  the walk starts or ends at. */
const attachments = new WeakMap();
function attach(m, g, target) {
  if (!attachments.has(g)) attachments.set(g, new Map());
  const cache = attachments.get(g);
  if (!cache.has(target.id)) cache.set(target.id, attachSpots(m, g, target));
  return cache.get(target.id);
}
function attachSpots(m, g, target) {
  const spots = target.building ? doorsOf(m, g, target.building) : [target.point];
  const links = [];
  for (const spot of spots) {
    const ids = g.near(spot[0], spot[1], 45).sort((a, b) => dist(g.nodes[a], spot) - dist(g.nodes[b], spot));
    let made = 0;
    for (const id of ids) {
      if (made >= 4) break;
      // A spot inside something (a parking lot under a building, a rooftop terrace) can't see out: let it join regardless.
      if (insideAny(g.obstacles, spot) || g.clear(spot, g.nodes[id])) {
        links.push({ node: id, point: spot, cost: dist(spot, g.nodes[id]) * COST.open });
        made++;
      }
    }
  }
  if (!links.length && spots.length) {
    // Nothing in reach (a lone building on the edge of the model): join the nearest junction.
    let best = null;
    for (const spot of spots) for (let id = 0; id < g.nodes.length; id++) {
      const d = dist(spot, g.nodes[id]);
      if (!best || d < best.cost) best = { node: id, point: spot, cost: d };
    }
    if (best) links.push({ ...best, cost: best.cost * COST.open });
  }
  return links;
}

// ── Routes ──

/** Shortest-route tree from one target to the whole network. */
function treeFrom(g, starts) {
  const n = g.nodes.length;
  const cost = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const via = new Array(n); // the edge each node was reached by
  const start = new Array(n);
  const heap = []; // binary heap of [cost, node]
  const push = (c, id) => {
    heap.push([c, id]);
    for (let i = heap.length - 1; i > 0; ) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1, r = l + 1;
        let s = i;
        if (l < heap.length && heap[l][0] < heap[s][0]) s = l;
        if (r < heap.length && heap[r][0] < heap[s][0]) s = r;
        if (s === i) break;
        [heap[s], heap[i]] = [heap[i], heap[s]];
        i = s;
      }
    }
    return top;
  };
  for (const s of starts) if (s.cost < cost[s.node]) { cost[s.node] = s.cost; start[s.node] = s.point; push(s.cost, s.node); }
  while (heap.length) {
    const [c, a] = pop();
    if (c > cost[a]) continue;
    for (const e of g.adj[a]) {
      const nc = c + e.cost;
      if (nc < cost[e.to]) {
        cost[e.to] = nc;
        prev[e.to] = a;
        via[e.to] = e;
        start[e.to] = start[a];
        push(nc, e.to);
      }
    }
  }
  return { cost, prev, via, start };
}

/**
 * A router from one target: `router(m, from)` returns `to => route`, cheap to call for every destination (the sidebar
 * previews a route on hover). A route is { points: [[x, z, kind], ...], length, seconds, climb, stairs } or null; `kind`
 * is how the walk reaches that point ('path', 'street', 'stairs', 'open').
 */
const routers = new WeakMap();
export function router(m, from) {
  const g = walkGraph(m);
  if (!routers.has(g)) routers.set(g, new Map());
  const cache = routers.get(g); // one per start, kept: hovering the list of starts goes back and forth over the same few
  if (!cache.has(from.id)) cache.set(from.id, makeRouter(m, g, from));
  return cache.get(from.id);
}
function makeRouter(m, g, from) {
  const tree = treeFrom(g, attach(m, g, from));
  const routes = new Map();
  return (to) => {
    if (!to || to.id === from.id) return null;
    if (!routes.has(to.id)) routes.set(to.id, routeTo(m, g, tree, to));
    return routes.get(to.id);
  };
}
function routeTo(m, g, tree, to) {
  let best = null;
  for (const l of attach(m, g, to)) {
    const c = tree.cost[l.node] + l.cost;
    if (c < Infinity && (!best || c < best.c)) best = { c, l };
  }
  if (!best) return null;
  const chain = [];
  for (let id = best.l.node; id !== -1; id = tree.prev[id]) chain.push(id);
  chain.reverse();
  const points = [[...tree.start[chain[0]], 'open']];
  for (const id of chain) points.push([...g.nodes[id], tree.via[id]?.kind ?? 'open']);
  points.push([...best.l.point, 'open']);
  return summarize(m, dedupe(points));
}

function dedupe(points) {
  return points.filter((p, i) => i === 0 || dist(p, points[i - 1]) > 0.3);
}

function summarize(m, points) {
  let length = 0, climb = 0, stairs = false;
  for (let i = 1; i < points.length; i++) {
    length += dist(points[i - 1], points[i]);
    climb += Math.max(0, m.heightAt(points[i][0], points[i][1]) - m.heightAt(points[i - 1][0], points[i - 1][1]));
    if (points[i][2] === 'stairs') stairs = true;
  }
  return { points, length, climb, stairs, seconds: length / WALK_SPEED + climb * CLIMB_SECONDS };
}
