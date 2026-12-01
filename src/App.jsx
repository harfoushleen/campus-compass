// Top-level component: holds the app state and lays out the screen.
//
//   sidebar      campus switcher + accordion of categories (and the details of a picked place)
//   map          the 3D campus, with pins for the open category or the picked place
//   top buttons  sidebar, search and light/dark buttons floating over the map
import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PLACES } from './data/places.js';
import { CAMPUSES, DEFAULT_CAMPUS } from './data/campuses.js';
import { inCategory } from './data/categories.js';
import { useI18n } from './i18n/index.jsx';
import { filterPlaces } from './utils/search.js';
import { useTheme } from './theme.js';
import Sidebar from './components/Sidebar.jsx';
import TopControls from './components/TopControls.jsx';
import SelectedBar from './components/SelectedBar.jsx';
import WalkBar from './components/WalkBar.jsx';

// The 3D view (and the Three.js library) is loaded separately, so the sidebar
// shows up right away while it downloads.
// memo: opening or closing the sidebar must not re-render the whole 3D scene.
const CampusView = lazy(() => import('./components/campus/CampusView.jsx').then((mod) => ({ default: memo(mod.default) })));

const NONE = []; // a campus that isn't on screen shows no pins
const isNarrow = () => window.matchMedia('(max-width: 719px)').matches;

export default function App() {
  const { t, localize } = useI18n();
  const [theme, toggleTheme] = useTheme();

  const [campus, setCampus] = useState(DEFAULT_CAMPUS);
  // Every campus gets its own 3D scene, built once and then kept (the first at start, the others once the browser is idle), so
  // switching campus just shows the other one. `ready` = the scenes that have drawn their first frame.
  const [mounted, setMounted] = useState([DEFAULT_CAMPUS]);
  const [ready, setReady] = useState([]);
  const [openCategory, setOpenCategory] = useState(null); // the open accordion row (one at a time)
  const [selectedId, setSelectedId] = useState(null);
  const [focus, setFocus] = useState(null); // { id, n }: asks the map to fly to a place
  // Sidebar: open by default on wide screens, closed on phones (where it covers the map).
  const [sidebarOpen, setSidebarOpen] = useState(() => !isNarrow());
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  // "Find your path": the walking-route panel. `walkInfo` comes from the 3D view on screen: { campus, targets, times, route }.
  const [walkOpen, setWalkOpen] = useState(false);
  const [walkFrom, setWalkFrom] = useState(null);
  const [walkTo, setWalkTo] = useState(null);
  const [walkPreview, setWalkPreview] = useState(null); // a start or destination being pointed at in the list
  const [walkActive, setWalkActive] = useState('from'); // the end being chosen: 'from' (A) or 'to' (B)
  const [walkInfo, setWalkInfo] = useState(null);

  const campusPlaces = useMemo(() => PLACES.filter((p) => p.campus === campus), [campus]);
  const placesByCampus = useMemo(() => Object.fromEntries(CAMPUSES.map((c) => [c.id, PLACES.filter((p) => p.campus === c.id)])), []);
  const categoryPlaces = useMemo(
    () => (openCategory ? campusPlaces.filter((p) => inCategory(p, openCategory)) : []),
    [campusPlaces, openCategory]
  );
  const selectedPlace = campusPlaces.find((p) => p.id === selectedId) ?? null;
  const results = useMemo(
    () => (query.trim() ? filterPlaces(PLACES, { campus, category: null, query, localize, t }) : []),
    [campus, query, localize, t]
  );

  // Picking a place (from the sidebar, the search, or the map): show its details in the sidebar.
  // `fly` moves the camera to it; tapping a building on the map doesn't need that.
  const select = useCallback((place, { fly = true } = {}) => {
    setWalkOpen(false); // (a place picked from the search closes "Find your path")
    setWalkTo(null);
    setWalkPreview(null);
    setSelectedId(place.id);
    setSidebarOpen(true);
    if (fly) setFocus((f) => ({ id: place.id, n: (f?.n ?? 0) + 1 }));
  }, []);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setQuery('');
  }, []);

  const pickFromSearch = (place) => {
    closeSearch();
    select(place);
  };

  const changeCampus = (id) => {
    if (id === campus) return;
    setCampus(id);
    setSelectedId(null);
    setOpenCategory(null);
    setWalkFrom(null);
    setWalkTo(null);
    setWalkPreview(null);
    setWalkActive('from');
    setMounted((list) => (list.includes(id) ? list : [...list, id])); // (normally built already, see below)
  };
  const readyHandlers = useMemo(() => Object.fromEntries(CAMPUSES.map((c) => [c.id, () => setReady((list) => (list.includes(c.id) ? list : [...list, c.id]))])), []);
  // The other campuses are built once the first scene is on screen and the browser has nothing better to do.
  useEffect(() => {
    if (!ready.length) return undefined;
    const rest = CAMPUSES.filter((c) => c.active && !mounted.includes(c.id)).map((c) => c.id);
    if (!rest.length) return undefined;
    const idle = window.requestIdleCallback ?? ((f) => setTimeout(f, 600));
    const cancel = window.cancelIdleCallback ?? clearTimeout;
    const handle = idle(() => setMounted((list) => [...list, ...rest.filter((id) => !list.includes(id))]), { timeout: 4000 });
    return () => cancel(handle);
  }, [ready, mounted]);
  const veil = !ready.includes(campus); // the scene on screen has not drawn yet (first load, or a switch before the other campus was built)

  // The map slides into its new place when the sidebar opens or closes (see .map-in and .map-out in styles.css). The map itself is
  // resized once, at the start: animating its size would redraw the whole 3D scene on every frame.
  const [mapShift, setMapShift] = useState(null);
  const firstRender = useRef(true);
  useLayoutEffect(() => {
    if (firstRender.current) { firstRender.current = false; return undefined; }
    setMapShift(sidebarOpen ? 'in' : 'out');
    const id = setTimeout(() => setMapShift(null), 450);
    return () => clearTimeout(id);
  }, [sidebarOpen]);

  // ── Find your path ──
  // First A is picked (the camera flies to it and pins it), then B (the route is drawn). Either end can be changed later.
  const walkTargets = walkInfo?.campus === campus ? walkInfo.targets : null;
  const known = (id) => (walkTargets?.some((x) => x.id === id) ? id : null);
  const fromId = known(walkFrom), toId = known(walkTo);
  const walk = useMemo(
    () =>
      walkOpen
        ? { from: fromId, to: toId, active: walkActive, previewFrom: walkActive === 'from' ? walkPreview : null, previewTo: walkActive === 'to' ? walkPreview : null }
        : null,
    [walkOpen, fromId, toId, walkActive, walkPreview]
  );
  const openWalk = useCallback((toPlace) => {
    setWalkOpen(true);
    setSelectedId(null);
    setOpenCategory(null);
    setWalkPreview(null);
    setWalkFrom(null);
    setWalkTo(toPlace?.id ?? null); // "Walk here" on a place: that place is B, and A is chosen next
    setWalkActive('from');
    setSidebarOpen(true);
  }, []);
  const closeWalk = useCallback(() => {
    setWalkOpen(false);
    setWalkFrom(null);
    setWalkTo(null);
    setWalkPreview(null);
    setWalkActive('from');
  }, []);
  /** A spot picked in the list (or tapped on the map) for the end being chosen. */
  const pickWalk = (id) => {
    setWalkPreview(null);
    if (walkActive === 'from') {
      setWalkFrom(id);
      if (toId === id) setWalkTo(null);
      setWalkActive('to');
    } else {
      setWalkTo(id);
      if (fromId === id) setWalkFrom(null);
      if (!fromId || fromId === id) setWalkActive('from');
    }
    if (isNarrow()) setSidebarOpen(false); // on a phone, show the map: the camera has flown to the pin or the route
  };
  const pickWalkRef = useRef(pickWalk);
  pickWalkRef.current = pickWalk;
  const chooseWalkEnd = (end) => {
    setWalkActive(end);
    setWalkPreview(null);
  };
  const clearWalkEnd = (end) => {
    (end === 'from' ? setWalkFrom : setWalkTo)(null);
    chooseWalkEnd(end);
  };
  const swapWalk = () => {
    setWalkFrom(toId);
    setWalkTo(fromId);
    setWalkActive(walkActive === 'from' ? 'to' : 'from');
  };

  const sidebarOpenRef = useRef(sidebarOpen);
  sidebarOpenRef.current = sidebarOpen;
  const walkOpenRef = useRef(walkOpen);
  walkOpenRef.current = walkOpen;
  // Tapping a building while "Find your path" is open makes it the destination.
  const onMapSelect = useCallback((place) => (walkOpenRef.current ? pickWalkRef.current(place.id) : select(place, { fly: false })), [select]);
  const onMapBackground = useCallback(() => { if (!sidebarOpenRef.current) setSelectedId(null); }, []);

  // Escape: close the search first, then the details, then (on phones) the drawer.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (searchOpen) closeSearch();
      else if (selectedId && sidebarOpen) setSelectedId(null);
      else if (walkOpen) closeWalk();
      else if (sidebarOpen && isNarrow()) setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [searchOpen, selectedId, sidebarOpen, closeSearch, walkOpen, closeWalk]);

  return (
    <div className={`app ${sidebarOpen ? 'sidebar-open' : ''} ${mapShift ? `map-${mapShift}` : ''}`}>
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        campus={campus}
        onCampus={changeCampus}
        places={campusPlaces}
        openCategory={openCategory}
        onToggleCategory={(id) => setOpenCategory((open) => (open === id ? null : id))}
        selectedPlace={selectedPlace}
        onSelect={select}
        onBack={() => setSelectedId(null)}
        walk={{
          open: walkOpen,
          targets: walkTargets,
          times: walkInfo?.campus === campus ? walkInfo.times : null,
          route: walkInfo?.campus === campus ? walkInfo.route : null,
          from: fromId,
          to: toId,
          preview: walkPreview,
          active: walkActive,
          onOpen: openWalk,
          onClose: closeWalk,
          onPick: pickWalk,
          onChoose: chooseWalkEnd,
          onClear: clearWalkEnd,
          onPreview: setWalkPreview,
          onSwap: swapWalk,
        }}
      />

      {/* On phones the sidebar is a drawer: tapping the dimmed map closes it. */}
      <div className="backdrop" onClick={() => setSidebarOpen(false)} aria-hidden="true" />

      <main className="content">
        <Suspense
          fallback={
            <div className="campus-loading" role="status">
              <span className="spinner" aria-hidden="true" />
              {t('loading3d')}
            </div>
          }
        >
          {/* One 3D scene per campus (src/campus/index.js), all kept; only the current campus is shown and draws. */}
          {mounted.map((id) => {
            const active = id === campus;
            return (
              <div key={id} className={`scene ${active ? 'active' : ''}`} aria-hidden={!active}>
                <CampusView
                  campus={id}
                  active={active}
                  places={active ? categoryPlaces : NONE}
                  allPlaces={placesByCampus[id]}
                  category={active ? openCategory : null}
                  selectedPlace={active ? selectedPlace : null}
                  focus={focus}
                  walk={active ? walk : null}
                  theme={theme}
                  onSelect={onMapSelect}
                  onBackgroundClick={onMapBackground}
                  onReady={readyHandlers[id]}
                  onWalk={setWalkInfo}
                />
              </div>
            );
          })}
        </Suspense>

        <div className={`campus-veil ${veil ? 'on' : ''}`} aria-hidden="true">
          <span className="spinner" />
        </div>

        <TopControls
          sidebarOpen={sidebarOpen}
          onMenu={() => setSidebarOpen((open) => !open)}
          theme={theme}
          onToggleTheme={toggleTheme}
          search={{ open: searchOpen, onOpen: () => setSearchOpen(true), onClose: closeSearch, query, onQuery: setQuery, results, onPick: pickFromSearch }}
        />

        <WalkBar
          visible={walkOpen && Boolean(fromId || toId) && !sidebarOpen}
          from={walkTargets?.find((x) => x.id === fromId)}
          to={walkTargets?.find((x) => x.id === toId)}
          route={walkInfo?.campus === campus ? walkInfo.route : null}
          onOpen={() => setSidebarOpen(true)}
          onClose={closeWalk}
        />
        <SelectedBar place={selectedPlace} visible={Boolean(selectedPlace) && !sidebarOpen} onOpen={() => setSidebarOpen(true)} onClear={() => setSelectedId(null)} />
      </main>
    </div>
  );
}
