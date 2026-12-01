// "Find your path" with the sidebar closed (on a phone, after picking A or B): a card at the bottom of the map with the
// route's start, end and walking time, or the end still to choose. Tap it to go on; the cross closes "Find your path".
import { useRef } from 'react';
import { useI18n } from '../i18n/index.jsx';
import { RouteSummary } from './WalkPanel.jsx';
import { CloseIcon, ForwardIcon, RouteIcon } from './icons.jsx';

export default function WalkBar({ visible, from, to, route, onOpen, onClose }) {
  const { t, localize } = useI18n();
  const last = useRef(null);
  if (from || to) last.current = { from, to, route };
  const shown = from || to ? { from, to, route } : last.current;
  if (!shown) return null;
  const done = shown.from && shown.to;
  return (
    <div className={`selected-bar walk-bar ${visible ? 'show' : ''}`} inert={!visible}>
      <button type="button" className="selected-main" onClick={onOpen}>
        <span className="cat-badge walk-gate">
          <RouteIcon size={16} />
        </span>
        <span className="place-text">
          <strong>
            {shown.from ? localize(shown.from.name) : 'A ?'} → {shown.to ? localize(shown.to.name) : 'B ?'}
          </strong>
          {done ? <RouteSummary route={shown.route} className="small" /> : <small>{t(shown.from ? 'walk.listTo' : 'walk.listFrom')}</small>}
        </span>
        <span className="selected-more">
          {t(done ? 'walk.change' : 'walk.choose')} <ForwardIcon size={16} />
        </span>
      </button>
      <button type="button" className="round-btn small" onClick={onClose} aria-label={t('walk.close')} title={t('walk.close')}>
        <CloseIcon size={16} />
      </button>
    </div>
  );
}
