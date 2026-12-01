// The sidebar: campus switcher on top, then either the accordion of categories, or, once a place
// is picked, that place's details (with a back arrow), or "Find your path" (walking routes). On wide screens it pushes the map aside;
// on phones it is a drawer over the map (tap outside to close).
import { useRef } from 'react';
import { useI18n } from '../i18n/index.jsx';
import CampusSwitcher from './CampusSwitcher.jsx';
import CategoryAccordion from './CategoryAccordion.jsx';
import PlaceDetails from './PlaceDetails.jsx';
import WalkPanel from './WalkPanel.jsx';
import { CollapseIcon, ForwardIcon, RouteIcon } from './icons.jsx';

export default function Sidebar({ open, onClose, campus, onCampus, places, openCategory, onToggleCategory, selectedPlace, onSelect, onBack, walk }) {
  const { t } = useI18n();
  // Keep showing the last place while the details slide out, so the content doesn't vanish mid-slide.
  const lastPlace = useRef(null);
  if (selectedPlace) lastPlace.current = selectedPlace;
  const shown = selectedPlace ?? lastPlace.current;
  const view = selectedPlace ? 'details' : walk.open ? 'walk' : 'list';
  const walkable = (place) => walk.targets?.some((x) => x.id === place.id);

  return (
    // `inert` keeps a closed panel out of reach of the keyboard and screen readers.
    <aside className="sidebar" id="sidebar" inert={!open} aria-label={t('appName')}>
      <header className="sb-header">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <div>
            <h1>{t('appName')}</h1>
            <p className="tagline">{t('tagline')}</p>
          </div>
        </div>
        <button type="button" className="round-btn sb-close" onClick={onClose} aria-label={t('closeMenu')} title={t('closeMenu')}>
          <CollapseIcon />
        </button>
      </header>

      <CampusSwitcher value={campus} onChange={onCampus} />

      <div className={`sb-views show-${view}`}>
        <div className="sb-view sb-list" inert={view !== 'list'}>
          <button type="button" className="walk-entry" onClick={() => walk.onOpen()}>
            <span className="cat-badge walk-gate">
              <RouteIcon size={18} />
            </span>
            <span className="place-text">
              <strong>{t('walk.title')}</strong>
              <small>{t('walk.entry')}</small>
            </span>
            <ForwardIcon className="row-arrow" size={16} />
          </button>
          <CategoryAccordion places={places} openId={openCategory} onToggle={onToggleCategory} selectedId={selectedPlace?.id} onSelect={onSelect} />
        </div>
        <div className="sb-view sb-details" inert={view !== 'details'}>
          {shown && <PlaceDetails key={shown.id} place={shown} onBack={onBack} onSelect={onSelect} onWalk={walkable(shown) ? walk.onOpen : null} />}
        </div>
        <div className="sb-view sb-walk" inert={view !== 'walk'}>
          {walk.open && <WalkPanel walk={walk} onBack={walk.onClose} />}
        </div>
      </div>
    </aside>
  );
}
