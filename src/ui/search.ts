// Address search: every token must appear, in order; addresses starting with the
// first token rank first (ported from search_addresses in parcel_explorer.py).
import type { AddressIndex } from '../data/queries';
import { h } from './dom';

export interface SearchHit { addr: string; parcelId: string; siteId: string; x: number; y: number }

export function allTokensPresent(text: string, tokens: string[]): boolean {
  let pos = 0;
  for (const t of tokens) {
    const at = text.indexOf(t, pos);
    if (at === -1) return false;
    pos = at + t.length;
  }
  return true;
}

export function searchIndex(idx: AddressIndex, lower: string[], query: string, limit = 8): SearchHit[] {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length || query.trim().length < 2) return [];
  const starts: number[] = [], contains: number[] = [];
  for (let i = 0; i < lower.length && starts.length < limit; i++) {
    const a = lower[i]!;
    if (!allTokensPresent(a, tokens)) continue;
    (a.startsWith(tokens[0]!) ? starts : contains).push(i);
  }
  return [...starts, ...contains].slice(0, limit).map((i) => ({
    addr: idx.addr[i]!, parcelId: idx.parcelId[i]!, siteId: idx.siteId[i]!, x: idx.x[i]!, y: idx.y[i]!,
  }));
}

export function mountSearch(el: HTMLElement, load: () => Promise<AddressIndex>, onPick: (hit: SearchHit) => void) {
  let idx: AddressIndex | null = null;
  let lower: string[] = [];
  let hits: SearchHit[] = [];
  let active = -1;
  const input = h('input', {
    type: 'search', placeholder: 'Search an address…', 'aria-label': 'Search for an address',
    autocomplete: 'off', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'search-results',
  });
  const list = h('ul', { class: 'search-results card', id: 'search-results', role: 'listbox', hidden: true });
  el.append(
    h('span', { html: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>' }),
    input, list);

  async function ensure() {
    if (idx) return idx;
    try {
      idx = await load();
      lower = idx.addr.map((a) => a.toLowerCase());
    } catch (e) {
      console.error(e);
    }
    return idx;
  }

  function render() {
    list.replaceChildren();
    const q = input.value.trim();
    if (!q || q.length < 2) {
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      return;
    }
    if (!idx) {
      list.append(h('li', { class: 'empty' }, 'Loading addresses…'));
    } else if (!hits.length) {
      list.append(h('li', { class: 'empty' }, 'No addresses found. Try a different search.'));
    } else {
      hits.forEach((hit, i) => {
        const li = h('li', { role: 'option', id: `sr-${i}`, 'aria-selected': String(i === active) },
          h('span', {}, hit.addr), h('small', {}, hit.parcelId));
        li.addEventListener('mousedown', (e) => { e.preventDefault(); pick(i); });
        list.append(li);
      });
    }
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-activedescendant', active >= 0 ? `sr-${active}` : '');
  }

  function pick(i: number) {
    const hit = hits[i];
    if (!hit) return;
    input.value = hit.addr;
    list.hidden = true;
    input.blur();
    onPick(hit);
  }

  let timer = 0;
  input.addEventListener('focus', () => { void ensure().then(() => { if (input.value) update(); }); });
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = window.setTimeout(update, 120);
  });
  async function update() {
    await ensure();
    hits = idx ? searchIndex(idx, lower, input.value) : [];
    active = hits.length ? 0 : -1;
    render();
  }
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { active = Math.min(hits.length - 1, active + 1); render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); render(); e.preventDefault(); }
    else if (e.key === 'Enter') { pick(active); }
    else if (e.key === 'Escape') { list.hidden = true; input.blur(); }
  });
  input.addEventListener('blur', () => setTimeout(() => { list.hidden = true; }, 100));
  window.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'SELECT') {
      e.preventDefault();
      input.focus();
    }
  });
  return { focus: () => input.focus() };
}
