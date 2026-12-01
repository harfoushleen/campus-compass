// "Find your path", in the sidebar: pick where you are (A), then where you want to go (B), and the map draws the walking route.
// The A and B boxes are search boxes; the list under them is for the end being chosen. Pointing at a spot in the list
// previews it on the map (its pin, and the route if the other end is picked); clicking picks it. The list shows walking times
// once the other end is picked. Routes come from src/campus/walk.js (through the 3D view).
import { useMemo, useState } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { placeSubtitle } from '../data/places.js';
import { CategoryBadge } from './CategoryIcon.jsx';
import { BackIcon, CloseIcon, GateIcon, SwapIcon } from './icons.jsx';

/** "3 min" (never less than 1). */
export const walkMinutes = (seconds, t) => t('walk.minutes', { count: Math.max(1, Math.round(seconds / 60)) });
/** "240 m", to the nearest 10 m. */
export const walkMetres = (metres, t) => t('walk.metres', { count: Math.max(10, Math.round(metres / 10) * 10) });

const GROUPS = ['gate', 'building', 'place'];
const GROUP_KEYS = { gate: 'walk.gates', building: 'walk.buildings', place: 'walk.places' };

export function TargetBadge({ target }) {
  if (target.kind === 'gate')
    return (
      <span className="cat-badge walk-gate">
        <GateIcon size={15} />
      </span>
    );
  return <CategoryBadge id={target.place.category} />;
}

/** One line under the panel's heading: "4 min · 310 m · stairs on the way". */
export function RouteSummary({ route, className = '' }) {
  const { t } = useI18n();
  if (!route) return null;
  return (
    <p className={`walk-summary ${className}`}>
      <strong>{walkMinutes(route.seconds, t)}</strong>
      <span>{walkMetres(route.length, t)}</span>
      <span>{route.stairs ? t('walk.stairs') : t('walk.noStairs')}</span>
    </p>
  );
}

/** One end of the walk (A or B): a search box showing the spot picked. Typing in it searches the list below. */
function EndField({ end, letter, label, placeholder, target, active, query, onFocus, onQuery, onClear }) {
  const { t, localize } = useI18n();
  const value = active && query !== null ? query : target ? localize(target.name) : '';
  return (
    <div className={`walk-field ${active ? 'active' : ''}`}>
      <span className="walk-field-label">{label}</span>
      <span className="walk-input">
        <span className={`walk-letter ${end}`} aria-hidden="true">{letter}</span>
        <input
          type="text"
          value={value}
          placeholder={placeholder}
          onFocus={(e) => {
            onFocus();
            e.target.select();
          }}
          onChange={(e) => onQuery(e.target.value)}
          aria-label={label}
          autoComplete="off"
        />
        {target && (
          <button type="button" className="walk-clear" onClick={onClear} aria-label={t('walk.clear')} title={t('walk.clear')}>
            <CloseIcon size={14} />
          </button>
        )}
      </span>
    </div>
  );
}

export default function WalkPanel({ walk, onBack }) {
  const { t, localize } = useI18n();
  const { targets, times, route, from, to, preview, active } = walk;
  // What is typed in the A or B box (null: nothing typed since the box was entered, so it shows the spot picked).
  const [query, setQuery] = useState(null);

  const name = (x) => localize(x.name);
  const sorted = useMemo(() => {
    if (!targets) return [];
    const order = (x) => GROUPS.indexOf(x.kind);
    return [...targets].sort((a, b) => order(a) - order(b) || localize(a.name).localeCompare(localize(b.name)));
  }, [targets, localize]);
  const subtitle = (x) => (x.kind === 'place' ? placeSubtitle(x.place, t) : '');

  const fromTarget = sorted.find((x) => x.id === from);
  const toTarget = sorted.find((x) => x.id === to);
  const chosen = active === 'from' ? from : to; // the spot picked for the end being chosen
  const other = active === 'from' ? to : from;
  const q = (query ?? '').trim().toLowerCase();
  const matches = sorted.filter((x) => x.id !== other && (!q || `${name(x)} ${subtitle(x)}`.toLowerCase().includes(q)));
  const previewTarget = preview ? sorted.find((x) => x.id === preview) : null;

  const choose = (end) => {
    if (end !== active) walk.onChoose(end);
    setQuery(null);
  };
  const clear = (end) => {
    walk.onClear(end);
    setQuery(null);
  };
  const pick = (id) => {
    walk.onPick(id);
    setQuery(null);
    document.activeElement?.blur?.(); // leave the box, so it shows the name just picked
  };

  return (
    <section className="walk" aria-labelledby="walk-title">
      {/* Stays at the top while the list scrolls under it. */}
      <div className="walk-head">
        <div className="details-top">
          <button type="button" className="round-btn" onClick={onBack} aria-label={t('back')} title={t('back')}>
            <BackIcon />
          </button>
          <h2 id="walk-title" className="walk-title">{t('walk.title')}</h2>
        </div>

        <div className="walk-ends">
          <div className="walk-fields">
            <EndField
              end="from"
              letter="A"
              label={t('walk.from')}
              placeholder={t('walk.searchFrom')}
              target={fromTarget}
              active={active === 'from'}
              query={query}
              onFocus={() => choose('from')}
              onQuery={setQuery}
              onClear={() => clear('from')}
            />
            <EndField
              end="to"
              letter="B"
              label={t('walk.to')}
              placeholder={t('walk.searchTo')}
              target={toTarget}
              active={active === 'to'}
              query={query}
              onFocus={() => choose('to')}
              onQuery={setQuery}
              onClear={() => clear('to')}
            />
          </div>
          <button
            type="button"
            className="round-btn small walk-swap"
            onClick={() => {
              walk.onSwap();
              setQuery(null);
            }}
            disabled={!from && !to}
            aria-label={t('walk.swap')}
            title={t('walk.swap')}
          >
            <SwapIcon size={16} />
          </button>
        </div>

        {/* The route on the map (the one being pointed at, else the one picked), or what to do next. */}
        <div className="walk-status" aria-live="polite">
          {route ? (
            <>
              {previewTarget && previewTarget.id !== chosen && <small className="walk-previewing">{t('walk.previewing', { name: name(previewTarget) })}</small>}
              <RouteSummary route={route} />
            </>
          ) : (
            <small className="muted">{t(active === 'from' ? 'walk.nextFrom' : 'walk.nextTo')}</small>
          )}
        </div>
      </div>

      {/* The spots to choose from, for A or B. Leaving the list puts the picked route back on the map. */}
      <div className="walk-list" onMouseLeave={() => walk.onPreview(null)}>
        <p className="walk-list-title">
          <span className={`walk-letter ${active}`} aria-hidden="true">{active === 'from' ? 'A' : 'B'}</span>
          {t(active === 'from' ? 'walk.listFrom' : 'walk.listTo')}
        </p>
        {GROUPS.map((g) => {
          const items = matches.filter((x) => x.kind === g);
          if (!items.length) return null;
          return (
            <section key={g} className="level-group">
              <h4>{t(GROUP_KEYS[g])}</h4>
              <ul>
                {items.map((x) => (
                  <li key={x.id}>
                    <button
                      type="button"
                      className={`place-row ${x.id === chosen ? 'selected' : ''} ${x.id === preview ? 'previewed' : ''}`}
                      aria-pressed={x.id === chosen}
                      onMouseEnter={() => walk.onPreview(x.id)}
                      onFocus={() => walk.onPreview(x.id)}
                      onBlur={() => walk.onPreview(null)}
                      onClick={() => pick(x.id)}
                    >
                      <TargetBadge target={x} />
                      <span className="place-text">
                        <strong>{name(x)}</strong>
                        {subtitle(x) && <small>{subtitle(x)}</small>}
                      </span>
                      {times?.[x.id] != null && <span className="walk-time">{walkMinutes(times[x.id], t)}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
        {targets && !matches.length && <p className="walk-empty">{t('walk.none')}</p>}
      </div>

      <p className="sheet-fineprint">{t('walk.approx')}</p>
    </section>
  );
}
