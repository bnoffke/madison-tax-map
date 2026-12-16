// Left control card: overlay, metric, filters, legend, actions.
import { METRICS, type MetricKey } from '../config/metrics';
import { AREA_OVERLAYS, type AreaOverlay, type OverlayMode } from '../config/overlays';
import type { AppState, Filters, Store } from '../state/store';
import { hasFilters, type City } from '../app/city';
import { h } from './dom';
import { renderLegend, type LegendInput } from './legend';

export interface PanelHooks {
  legend(): LegendInput;
  openGlossary(term?: string): void;
  share(): void;
  toggleCompare(): void;
  city(): City | null;
}

const MODE_LABELS: Record<OverlayMode, string> = {
  auto: 'Auto',
  area_plans: 'Plans',
  alder_districts: 'Districts',
  parcels: 'Parcels',
};
const MODE_TITLES: Record<OverlayMode, string> = {
  auto: 'Area overlay when zoomed out, parcels when zoomed in',
  area_plans: 'Always show area plans',
  alder_districts: 'Always show alder districts',
  parcels: 'Always show parcels',
};

export function mountPanel(el: HTMLElement, store: Store, hooks: PanelHooks) {
  const overlaySec = h('div', { class: 'section' });
  const metricSec = h('div', { class: 'section' });
  const legendSec = h('div', { class: 'section legend', 'aria-live': 'polite' });
  const filterSec = h('div', { class: 'section' });
  const actions = h('div', { class: 'row-actions' });
  let filtersOpen = false;
  let compact = true;

  // Phones: the card is a bottom sheet that rests collapsed (handle + legend).
  const mobile = window.matchMedia('(max-width: 760px)');
  const handle = h('button', { class: 'mobile-toggle sheet-handle', type: 'button', 'aria-expanded': 'false', 'aria-controls': el.id || undefined });
  const setCollapsed = (c: boolean) => {
    el.classList.toggle('collapsed', c);
    handle.setAttribute('aria-expanded', String(!c));
    handle.replaceChildren(h('span', { class: 'grip', 'aria-hidden': 'true' }), c ? 'Layers, colors & filters' : 'Hide settings');
  };
  handle.addEventListener('click', () => setCollapsed(!el.classList.contains('collapsed')));
  setCollapsed(mobile.matches);
  mobile.addEventListener('change', (e) => setCollapsed(e.matches));

  el.append(handle, overlaySec, legendSec, metricSec, filterSec, actions);

  function renderOverlay(s: AppState) {
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Overlay' });
    (Object.keys(MODE_LABELS) as OverlayMode[]).forEach((m) => {
      seg.append(h('button', {
        type: 'button', 'aria-pressed': String(s.mode === m), title: MODE_TITLES[m],
        onclick: () => {
          const patch: Partial<AppState> = { mode: m };
          if (m === 'parcels' && METRICS.find((x) => x.key === s.metric)?.aggregateOnly) patch.metric = 'nt';
          store.set(patch);
        },
      }, MODE_LABELS[m]));
    });
    overlaySec.replaceChildren(
      h('p', { class: 'section-title' }, 'Overlay',
        h('button', { class: 'info-btn', type: 'button', onclick: () => hooks.openGlossary('Parcel') }, 'What are these?')),
      seg,
    );
    if (s.mode === 'auto') {
      const sub = h('div', { class: 'seg two', role: 'group', 'aria-label': 'Zoomed-out overlay' });
      (Object.keys(AREA_OVERLAYS) as AreaOverlay[]).forEach((a) => {
        sub.append(h('button', {
          type: 'button', 'aria-pressed': String(s.area === a),
          onclick: () => store.set({ area: a }),
        }, AREA_OVERLAYS[a].label));
      });
      overlaySec.append(h('div', { class: 'subtoggle' }, h('span', {}, 'Zoomed out'), sub));
    }
  }

  function renderMetrics(s: AppState) {
    const list = h('div', { class: 'metrics', role: 'radiogroup', 'aria-label': 'Metric' });
    for (const m of METRICS) {
      const disabled = m.aggregateOnly && s.mode === 'parcels';
      list.append(h('button', {
        type: 'button', role: 'radio', class: `metric${compact ? ' compact' : ''}`,
        'aria-checked': String(s.metric === m.key), 'aria-disabled': String(disabled),
        title: disabled ? 'Only available for area plans and alder districts' : m.blurb,
        onclick: () => { if (!disabled) store.set({ metric: m.key as MetricKey }); },
      },
      h('span', { class: 'dot' }),
      h('span', {}, h('b', {}, m.label), h('span', { class: 'blurb' }, m.blurb)),
      m.aggregateOnly ? h('span', { class: 'tag' }, 'Areas') : null));
    }
    metricSec.replaceChildren(
      h('p', { class: 'section-title' }, 'Color by',
        h('span', {},
          h('button', { class: 'info-btn', type: 'button', title: compact ? 'Show descriptions' : 'Hide descriptions',
            onclick: () => { compact = !compact; renderMetrics(store.get()); } }, compact ? 'Details' : 'Less'),
          ' · ',
          h('button', { class: 'info-btn', type: 'button', onclick: () => hooks.openGlossary(METRICS.find((m) => m.key === s.metric)?.label) }, 'Glossary'))),
      list,
    );
  }

  function renderFilters(s: AppState) {
    const city = hooks.city();
    const f = s.filters;
    const active = [...f.ap, ...f.ad, f.pc, f.pu].filter(Boolean).length;
    const det = h('details', { class: 'filters' });
    if (filtersOpen) det.setAttribute('open', '');
    det.addEventListener('toggle', () => { filtersOpen = det.open; });
    det.append(h('summary', { class: 'section-title' }, 'Filter parcels',
      active ? h('span', { class: 'count' }, `${active} active`) : h('span', {}, '▾')));
    if (!city) {
      det.append(h('div', { class: 'skeleton' }));
    } else {
      const opts = city.filterOptions(f);
      const set = (patch: Partial<Filters>) => store.set({ filters: city.sanitize({ ...f, ...patch }) });
      const multi = (label: string, key: 'ap' | 'ad', options: string[]) => {
        const chosen = f[key];
        const sel = h('select', { 'aria-label': label, onchange: (e: Event) => {
          const v = (e.target as HTMLSelectElement).value;
          if (v) set({ [key]: [...chosen, v] } as Partial<Filters>);
        } }, h('option', { value: '' }, chosen.length ? 'Add another…' : 'All'),
        ...options.filter((o) => !chosen.includes(o)).map((o) => h('option', { value: o }, o)));
        const chips = h('div', { class: 'chips' }, ...chosen.map((v) => h('span', { class: 'chip' }, v,
          h('button', { type: 'button', 'aria-label': `Remove ${v}`, onclick: () => set({ [key]: chosen.filter((x) => x !== v) } as Partial<Filters>) }, '×'))));
        return h('label', {}, label, sel, chosen.length ? chips : null);
      };
      const single = (label: string, key: 'pc' | 'pu', options: string[]) =>
        h('label', {}, label, h('select', { 'aria-label': label, onchange: (e: Event) => {
          set({ [key]: (e.target as HTMLSelectElement).value || null } as Partial<Filters>);
        } }, h('option', { value: '' }, 'All'), ...options.map((o) => h('option', { value: o, selected: f[key] === o }, o))));
      det.append(h('div', { class: 'filter-grid' },
        multi('Area plans', 'ap', opts.ap),
        multi('Alder districts', 'ad', opts.ad),
        single('Property class', 'pc', opts.pc),
        single('Property use', 'pu', opts.pu),
        hasFilters(f)
          ? h('div', {}, h('span', { style: 'font-size:12px;color:var(--ink-3)' }, `${city.filteredCount().toLocaleString()} parcels match · `),
              h('button', { class: 'link-btn', type: 'button', onclick: () => store.set({ filters: { ap: [], ad: [], pc: null, pu: null } }) }, 'Clear filters'))
          : null,
      ));
    }
    filterSec.replaceChildren(det);
  }

  function renderActions(s: AppState) {
    actions.replaceChildren(
      h('button', { class: 'btn grow', type: 'button', onclick: hooks.share, title: 'Copy a link to this view' }, 'Share'),
      h('button', { class: `btn grow${s.compare ? ' primary' : ''}`, type: 'button', onclick: hooks.toggleCompare, 'aria-pressed': String(!!s.compare) },
        s.compare ? 'Exit compare' : 'Compare'),
      h('button', { class: 'btn', type: 'button', onclick: () => hooks.openGlossary(), title: 'Definitions and methodology' }, 'Glossary'),
    );
  }

  function renderLegendNow() { renderLegend(legendSec, hooks.legend()); }

  const all = (s: AppState) => { renderOverlay(s); renderMetrics(s); renderFilters(s); renderActions(s); renderLegendNow(); };
  all(store.get());
  store.subscribe((s, p) => {
    if (s.mode !== p.mode || s.area !== p.area) renderOverlay(s);
    if (s.metric !== p.metric || s.mode !== p.mode) renderMetrics(s);
    if (s.filters !== p.filters) renderFilters(s);
    if (s.compare !== p.compare) renderActions(s);
    if (s.metric !== p.metric || s.mode !== p.mode || s.area !== p.area || s.filters !== p.filters) renderLegendNow();
  });

  return {
    refreshLegend: renderLegendNow,
    refreshFilters: () => renderFilters(store.get()),
  };
}
