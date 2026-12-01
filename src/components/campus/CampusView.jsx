// The 3D campus: canvas, camera controls, pins and the small buttons floating over it.
// This file (and everything it imports, including Three.js) is loaded separately
// from the rest of the app, so the sidebar appears before the 3D view is ready.
//
// `campus` picks the model (src/campus/index.js). App keeps one of these mounted per campus and shows one at a time
// (`active`), so switching campus is instant: the other scene is already built and drawn.
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, PerspectiveCamera } from '@react-three/drei';
import { getModel } from '../../campus/index.js';
import { FLY_DURATION, LABELS } from '../../campus/common.js';
import { centroid } from '../../campus/geometry.js';
import { keepAboveGround } from '../../campus/cameraGuard.js';
import { buildingTop } from '../../campus/details.js';
import { useI18n } from '../../i18n/index.jsx';
import Buildings from './Buildings.jsx';
import Details from './Details.jsx';
import Lamps from './Lamps.jsx';
import Site from './Site.jsx';
import Horizon from './Horizon.jsx';
import ParkingLayer from './ParkingLayer.jsx';
import OffscreenMarker from './OffscreenMarker.jsx';
import Hangouts from './Hangouts.jsx';
import FacilityPins from './FacilityPins.jsx';
import WalkRoute, { WalkPins } from './WalkRoute.jsx';
import SceneTheme from './SceneTheme.jsx';
import { ModelContext } from './model.js';
import { groupPins, placeFocus } from '../../campus/pins.js';
import { router, targetCentre, walkTargets } from '../../campus/walk.js';
import { LabelContext, LabelLayout, createLabelRegistry } from './labels.jsx';
import { visibleRange } from './viewport.js';

const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// The default view. On screens narrower than the reference image (phones), the camera moves
// back along the same line. Not all the way back to fit the full width, which would make the
// campus tiny: the sides are cropped a little and users can pan. A campus whose reference
// image is much wider than a phone (Byblos) can give a `narrowTarget`: the point phones look at,
// so the buildings are in the middle instead of the far end of the campus.
function initialView(m, aspect) {
  const { CAMERA } = m;
  const scale = Math.max(1, (CAMERA.referenceAspect / aspect) ** CAMERA.narrowScreenFit);
  const target = CAMERA.narrowTarget && aspect < CAMERA.narrowBelowAspect ? CAMERA.narrowTarget : CAMERA.target;
  return { target, position: CAMERA.position.map((p, i) => target[i] + (p - CAMERA.target[i]) * scale) };
}

/** Camera view of a ground point [x, z]: looking from the default direction, `distance` metres away. */
function viewOf(m, [x, z], distance) {
  const { CAMERA } = m;
  const dir = new THREE.Vector3(...CAMERA.position).sub(new THREE.Vector3(...CAMERA.target)).normalize();
  const target = [x, m.heightAt(x, z), z];
  return { target, position: [target[0] + dir.x * distance, target[1] + dir.y * distance, target[2] + dir.z * distance] };
}

/** Camera view of one building, looking from the default direction. */
function buildingView(m, id, distance) {
  const b = m.BUILDINGS.find((x) => x.id === id);
  return viewOf(m, centroid(b.parts.flatMap((p) => p.footprint)), distance);
}

/** A view from above (`tilt` radians from straight down), facing the same way as the default view. */
function aerialOf(m, [x, z], distance, tilt = 0.4) {
  const { CAMERA } = m;
  const hx = CAMERA.position[0] - CAMERA.target[0], hz = CAMERA.position[2] - CAMERA.target[2], h = Math.hypot(hx, hz) || 1;
  const target = [x, m.heightAt(x, z), z];
  const side = Math.sin(tilt) * distance;
  return { target, position: [x + (hx / h) * side, target[1] + Math.cos(tilt) * distance, z + (hz / h) * side] };
}

/** A view from above that fits all these [x, z] points on a view `aspect` wide (narrow phone screens need more distance). */
function framedAerial(m, points, aspect = 1.5) {
  const xs = points.map((p) => p[0]), zs = points.map((p) => p[1]);
  const centre = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2];
  const spread = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
  return aerialOf(m, centre, Math.min(m.CAMERA.maxDistance ?? 1000, Math.max(170, 60 + (spread * 2.3) / Math.min(1, aspect * 1.1))));
}

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2); // ease in-out

function Controls({ m, controlsRef, flyRef, active }) {
  const { CAMERA } = m;
  const { BOUNDS } = m;
  const { size, invalidate, gl } = useThree();
  // Computed once on mount, so resizing the window doesn't undo the user's camera moves. The aspect is that of the part of
  // the canvas that is on screen (the sidebar may cover the start of it).
  const [initial] = useState(() => {
    const [from, to] = visibleRange(gl.domElement, size.width);
    return initialView(m, (to - from) / size.height);
  });
  const flight = useRef(null);
  const [minY, maxY] = CAMERA.targetHeight ?? [0, 40]; // how high or low the orbit point may go

  // flyRef.current(position, target, seconds?): smoothly moves the camera to a new view.
  flyRef.current = (position, target, seconds) => {
    const controls = controlsRef.current;
    if (!controls) return;
    flight.current = {
      start: performance.now(),
      duration: reduceMotion() ? 1 : (seconds ?? FLY_DURATION) * 1000, // "reduce motion": jump straight there
      fromPos: controls.object.position.clone(),
      fromTarget: controls.target.clone(),
      toPos: new THREE.Vector3(...position),
      toTarget: new THREE.Vector3(...target),
    };
    invalidate();
  };

  // Development only: lets the screenshot scripts set the camera, window.__setCamera([x, y, z, tx, ty, tz]),
  // and read it back, window.__getCamera() -> { position, target }.
  useEffect(() => {
    if (!import.meta.env.DEV || !active) return undefined;
    const set = ([x, y, z, tx, ty, tz]) => flyRef.current([x, y, z], [tx, ty, tz]);
    const get = () => ({ position: controlsRef.current.object.position.toArray(), target: controlsRef.current.target.toArray() });
    window.__setCamera = set;
    window.__getCamera = get;
    return () => {
      if (window.__setCamera === set) delete window.__setCamera; // (the campus that takes over may already have set its own)
      if (window.__getCamera === get) delete window.__getCamera;
    };
  }, [flyRef, controlsRef, active]);

  useFrame(() => {
    const f = flight.current, controls = controlsRef.current;
    if (!f || !controls) return;
    const t = Math.min(1, (performance.now() - f.start) / f.duration);
    controls.object.position.lerpVectors(f.fromPos, f.toPos, ease(t));
    controls.target.lerpVectors(f.fromTarget, f.toTarget, ease(t));
    controls.update();
    if (t < 1) invalidate(); // keep drawing until the flight ends
    else flight.current = null;
  });

  return (
    <>
      <PerspectiveCamera makeDefault position={initial.position} fov={CAMERA.fov} near={CAMERA.near ?? 5} far={CAMERA.far ?? 4000} />
      <OrbitControls
        ref={controlsRef}
        makeDefault
        target={initial.target}
        enableDamping
        minDistance={CAMERA.minDistance}
        maxDistance={CAMERA.maxDistance}
        minPolarAngle={CAMERA.minPolarAngle}
        maxPolarAngle={CAMERA.maxPolarAngle}
        onStart={() => (flight.current = null)} // a touch cancels any camera flight
        // Keep the point the camera orbits around inside the scene, so users can't pan away, and keep it and the
        // camera above the ground. This runs after every controls update, so it covers orbiting, panning, zooming
        // and camera flights alike.
        onChange={(e) => {
          const controls = e?.target;
          const t = controls?.target;
          if (!t) return;
          t.x = Math.min(BOUNDS.maxX, Math.max(BOUNDS.minX, t.x));
          t.z = Math.min(BOUNDS.maxZ, Math.max(BOUNDS.minZ, t.z));
          t.y = Math.min(maxY, Math.max(minY, t.y));
          keepAboveGround(m.heightAt, controls.object, t);
        }}
      />
    </>
  );
}

/** Redraws when the sidebar opens or closes (the canvas keeps its size, but the labels and markers care which part is visible),
 *  and when this scene becomes the visible one. */
function Refresh({ active }) {
  const { gl, invalidate } = useThree();
  const activeRef = useRef(active);
  activeRef.current = active;
  useEffect(() => {
    const content = gl.domElement.closest('.content');
    if (!content || !window.ResizeObserver) return undefined;
    const ro = new ResizeObserver(() => { if (activeRef.current) invalidate(); }); // the campus that is hidden stays as it is
    ro.observe(content);
    return () => ro.disconnect();
  }, [gl, invalidate]);
  useEffect(() => { if (active) invalidate(); }, [active, invalidate]);
  return null;
}

/**
 * campus         id of the campus to show ('beirut', 'byblos')
 * active         whether this is the campus on screen (the other stays loaded, with its first frame drawn, and is hidden)
 * places         the places of the open sidebar category (their pins show while nothing is picked)
 * allPlaces      every place on this campus
 * category       the open sidebar category, or null
 * selectedPlace  the picked place: only its pin shows
 * focus          { id, n }: when `n` changes, fly the camera to place `id`
 * walk           "Find your path", or null when it is closed: { from, to, previewFrom, previewTo, active }. from/to are the
 *                picked A and B (target ids, see src/campus/walk.js); a preview (hovered in the list) stands in for its end;
 *                active ('from' or 'to') is the end being chosen.
 * onWalk         told { campus, targets, times, route } while this campus is on screen: the spots a walk can start or end at,
 *                the walking times (s) shown in the list, and the length, time and climb of the route drawn
 */
export default function CampusView({ campus, active = true, places, allPlaces, category, selectedPlace, focus, walk, theme, onSelect, onBackgroundClick, onReady, onWalk }) {
  const { t, localize } = useI18n();
  const m = useMemo(() => getModel(campus), [campus]);
  const [labelRegistry] = useState(createLabelRegistry);
  const toolbarRef = useRef();
  const [showLabels, setShowLabels] = useState(LABELS.showByDefault);
  // The grey blocks round the campus can be hidden, to see the campus alone (campuses that draw them). Remembered between visits.
  const hasCity = Boolean(m.SURROUNDINGS);
  const [showCity, setShowCity] = useState(() => {
    try { return localStorage.getItem('campus-city') !== 'off'; } catch { return true; }
  });
  const toggleCity = () => setShowCity((v) => {
    try { localStorage.setItem('campus-city', v ? 'off' : 'on'); } catch { /* private mode: not remembered */ }
    return !v;
  });
  const controlsRef = useRef();
  const flyRef = useRef(() => {});
  const wrapperRef = useRef();
  // Labels floating over the 3D view are placed in this layer (see .campus-labels).
  const labelsRef = useRef();

  // Off-screen markers (e.g. "Gezairi →") with the point they track (top of the building).
  const markers = useMemo(
    () =>
      m.OFFSCREEN_MARKERS.map((marker) => {
        const b = m.BUILDINGS.find((x) => x.id === marker.buildingId);
        const [cx, cz] = centroid(b.parts.flatMap((p) => p.footprint));
        return { ...marker, point: [cx, buildingTop(m, b) * 0.6, cz] };
      }),
    [m]
  );
  // One DOM element (and its arrow) per off-screen marker, positioned by <OffscreenMarker>.
  const markerRefs = useRef(markers.map(() => ({ el: { current: null }, arrow: { current: null } })));

  // Pins: none by default. Picking a place shows just its pin; otherwise the open category
  // shows a pin for each of its places (places in the same building share one pin with a count).
  const pinGroups = useMemo(() => {
    const shown = selectedPlace ? [selectedPlace] : category ? places : [];
    return groupPins(m, shown, category);
  }, [m, places, category, selectedPlace]);

  // When a category is open, buildings that hold none of its places are greyed out.
  const activeIds = useMemo(() => {
    if (!category || !places.some((p) => p.building || m.BUILDINGS.some((b) => b.id === p.id))) return null;
    return new Set(places.flatMap((p) => [p.id, p.building].filter(Boolean)));
  }, [m, places, category]);

  // ── Find your path ──
  const targets = useMemo(() => walkTargets(m, allPlaces), [m, allPlaces]);
  const targetById = (id) => (id ? targets.find((x) => x.id === id) ?? null : null);
  // A and B as shown: a start or destination being pointed at in the list stands in for the one picked.
  const fromT = walk ? targetById(walk.previewFrom ?? walk.from) : null;
  const toT = walk ? targetById(walk.previewTo ?? walk.to) : null;
  const route = useMemo(() => (fromT && toT ? router(m, fromT)(toT) : null), [m, fromT, toT]);
  // Times in the list: from A to each spot while B is being chosen; while A is being chosen, from B to each spot (the walk the
  // other way, near enough).
  const fixed = walk ? targetById(walk.active === 'from' ? walk.to : walk.from) : null;
  const times = useMemo(() => {
    if (!fixed) return null;
    const walkTo = router(m, fixed);
    return Object.fromEntries(targets.map((x) => [x.id, walkTo(x)?.seconds ?? null]));
  }, [m, fixed, targets]);
  useEffect(() => {
    if (!active) return;
    onWalk?.({ campus, targets, times, route: route && { length: route.length, seconds: route.seconds, climb: route.climb, stairs: route.stairs } });
  }, [active, campus, targets, times, route, onWalk]);

  // The camera looks down from above while "Find your path" is open: the whole campus when it opens, A once it is picked,
  // then the whole route once B is. Closing it flies back to the default view.
  const wasWalking = useRef(false);
  /** Width over height of the part of the map on screen. */
  const viewAspect = () => {
    const el = wrapperRef.current, canvas = el?.querySelector('canvas');
    if (!el || !canvas) return 1.5;
    const [from, to] = visibleRange(canvas, el.clientWidth);
    return (to - from) / el.clientHeight;
  };
  useEffect(() => {
    if (!active) return;
    const from = walk && targetById(walk.from), to = walk && targetById(walk.to);
    let view = null;
    if (walk && from && to) {
      const r = router(m, from)(to);
      if (r) view = framedAerial(m, r.points, viewAspect());
    } else if (walk && (from || to)) {
      view = aerialOf(m, targetCentre(m, from ?? to), 300);
    } else if (walk && !wasWalking.current) {
      view = framedAerial(m, m.CAMPUS_CORE ?? (m.CAMPUS_OUTLINE?.length ? m.CAMPUS_OUTLINE : m.BUILDINGS.flatMap((b) => b.parts[0].footprint)), viewAspect());
    } else if (!walk && wasWalking.current) {
      defaultView();
    }
    wasWalking.current = Boolean(walk);
    if (view) flyRef.current(view.position, view.target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, Boolean(walk), walk?.from, walk?.to]);

  // A route previewed from the list that runs off the screen: once the pointer rests on it, the camera pulls back to show it.
  useEffect(() => {
    if (!active || !route || !(walk?.previewFrom || walk?.previewTo)) return undefined;
    const timer = setTimeout(() => {
      const camera = controlsRef.current?.object, canvas = wrapperRef.current?.querySelector('canvas');
      if (!camera || !canvas) return;
      const [left, right] = visibleRange(canvas, wrapperRef.current.clientWidth);
      const width = canvas.clientWidth, height = canvas.clientHeight, v = new THREE.Vector3();
      const offScreen = route.points.some(([x, z]) => {
        v.set(x, m.heightAt(x, z), z).project(camera);
        const px = ((v.x + 1) / 2) * width, py = ((1 - v.y) / 2) * height;
        return v.z > 1 || px < left + 30 || px > right - 30 || py < 70 || py > height - 90; // clear of the buttons
      });
      if (!offScreen) return;
      const view = framedAerial(m, route.points, viewAspect());
      flyRef.current(view.position, view.target, 0.8);
    }, 450);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route]);

  // The building to highlight: the destination (or the start) of the route shown, else the selected place itself, or the
  // building it's in.
  const selectedId = walk ? (toT ?? fromT)?.building ?? null : selectedPlace ? selectedPlace.building || selectedPlace.id : null;

  const selectById = (id) => {
    const place = allPlaces.find((p) => p.id === id);
    if (place) onSelect(place);
  };

  // A category was opened: frame all of its pins so none are off-screen.
  useEffect(() => {
    if (!category || selectedPlace || pinGroups.length === 0) return;
    const xs = pinGroups.map((g) => g.anchor[0]), zs = pinGroups.map((g) => g.anchor[2]);
    const centre = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2];
    const spread = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
    const view = viewOf(m, centre, Math.min(m.CAMERA.maxFrameDistance ?? 560, Math.max(270, 170 + spread * 2.4)));
    flyRef.current(view.position, view.target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category]);

  // A place was picked in the sidebar or the search: fly to it.
  useEffect(() => {
    if (!focus) return;
    const place = allPlaces.find((p) => p.id === focus.id);
    const spot = place && placeFocus(m, place);
    if (!spot) return;
    const view = viewOf(m, spot, place.building || m.BUILDINGS.some((b) => b.id === place.id) ? 200 : 130);
    flyRef.current(view.position, view.target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.n]);

  const defaultView = () => {
    const canvas = wrapperRef.current.querySelector('canvas');
    const [from, to] = visibleRange(canvas, wrapperRef.current.clientWidth);
    const view = initialView(m, (to - from) / wrapperRef.current.clientHeight);
    flyRef.current(view.position, view.target);
  };

  // Each time this campus is switched to, the camera flies from wherever it was left to the default view.
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) {
      const canvas = wrapperRef.current.querySelector('canvas');
      const [from, to] = visibleRange(canvas, wrapperRef.current.clientWidth);
      const view = initialView(m, (to - from) / wrapperRef.current.clientHeight);
      flyRef.current(view.position, view.target); // same speed as the Default view button
    }
    wasActive.current = active;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const goToBuilding = (marker) => {
    const view = buildingView(m, marker.buildingId, marker.viewDistance);
    flyRef.current(view.position, view.target);
    selectById(marker.buildingId);
  };

  return (
    <div className="campus" ref={wrapperRef}>
      <Canvas
        frameloop="demand" // only redraw when something changes: saves battery
        dpr={[1, 1.75]}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        onPointerMissed={onBackgroundClick}
        // Tell the app when the first frame is on screen (it fades the campus-switch veil out then).
        onCreated={() => requestAnimationFrame(() => requestAnimationFrame(() => onReady?.()))}
      >
        <ModelContext.Provider value={m}>
          <SceneTheme theme={theme} />
          <LabelContext.Provider value={{ registry: labelRegistry, portal: labelsRef }}>
            <Refresh active={active} />
            <Controls m={m} controlsRef={controlsRef} flyRef={flyRef} active={active} />
            <Site showLabels={showLabels} showCity={showCity} />
            <Horizon />
            <Details />
            <Lamps />
            <Buildings
              activeIds={activeIds}
              selectedId={selectedId}
              onSelect={selectById}
              showLabels={showLabels}
            />
            <ParkingLayer showUnderground={category === 'parking'} />
            <Hangouts />
            <WalkRoute route={route} theme={theme} />
            {walk && <WalkPins from={fromT} to={toT} name={(x) => localize(x.name)} />}
            <FacilityPins groups={pinGroups} selectedId={selectedPlace?.id} onSelect={selectById} name={(p) => localize(p.name)} />
            {markers.map((marker, i) => (
              <OffscreenMarker
                key={marker.buildingId}
                point={marker.point}
                elementRef={markerRefs.current[i].el}
                arrowRef={markerRefs.current[i].arrow}
                avoidRef={toolbarRef}
              />
            ))}
            {/* Decides which labels show; keeps them off the toolbar, the top buttons and the off-screen markers. */}
            <LabelLayout
              container={labelsRef}
              obstacles={() => [
                toolbarRef.current,
                ...markerRefs.current.map((mk) => mk.el.current),
                ...document.querySelectorAll('.topbar .fab, .topbar .search-box'),
              ]}
            />
          </LabelContext.Provider>
        </ModelContext.Provider>
      </Canvas>
      <div className="campus-labels" ref={labelsRef} />

      {markers.map((marker, i) => (
        <button
          key={marker.buildingId}
          type="button"
          className="offscreen-marker"
          ref={(el) => (markerRefs.current[i].el.current = el)}
          onClick={() => goToBuilding(marker)}
        >
          {t(marker.labelKey)}
          <span className="offscreen-arrow" ref={(el) => (markerRefs.current[i].arrow.current = el)} aria-hidden="true">
            →
          </span>
        </button>
      ))}

      {/* Toolbar at the bottom of the 3D view, clear of the tall buildings' labels at the top. */}
      <div className="campus-toolbar" ref={toolbarRef}>
        <button
          type="button"
          className={`campus-button ${showLabels ? 'active' : ''}`}
          aria-pressed={showLabels}
          onClick={() => setShowLabels((v) => !v)}
        >
          {t('labels')}
        </button>
        {hasCity && (
          <button type="button" className={`campus-button ${showCity ? 'active' : ''}`} aria-pressed={showCity} onClick={toggleCity}>
            {t('cityBlocks')}
          </button>
        )}
        <button type="button" className="campus-button" onClick={defaultView}>
          {t('resetView')}
        </button>
      </div>

      <p className="campus-attribution">
        © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors
      </p>
    </div>
  );
}
