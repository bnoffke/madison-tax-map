import { GLOSSARY } from '../config/glossary';
import { $, h } from './dom';

let built = false;

function build(dlg: HTMLDialogElement) {
  const body = h('div', { class: 'glossary-body' });
  for (const sec of GLOSSARY) {
    body.append(h('h3', {}, sec.label));
    for (const t of sec.terms) {
      const el = h('div', { class: 'term', 'data-term': t.term.toLowerCase() },
        h('h4', {}, t.term),
        h('p', {}, t.definition));
      if (t.formulaHtml) el.append(h('div', { html: t.formulaHtml }));
      if (t.interpretation) el.append(h('ul', {}, ...t.interpretation.map((x) => h('li', {}, x))));
      if (t.note) el.append(h('p', { class: 'note' }, t.note));
      body.append(el);
    }
  }
  body.append(h('p', { style: 'margin-top:16px;color:var(--ink-3);font-size:12.5px' },
    'Column definitions for the underlying data: ',
    h('a', { href: 'https://bnoffke.github.io/stmsn_dbt/', target: '_blank', rel: 'noopener' }, 'data dictionary (dbt docs)'), '.'));
  dlg.append(
    h('div', { class: 'glossary-head' }, h('h2', {}, 'Glossary'),
      h('button', { class: 'close-btn', style: 'position:static', type: 'button', 'aria-label': 'Close', onclick: () => dlg.close() }, '×')),
    body,
  );
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
}

export function openGlossary(term?: string): void {
  const dlg = $('glossary') as HTMLDialogElement;
  if (!built) { build(dlg); built = true; }
  dlg.showModal();
  if (term) {
    const el = dlg.querySelector<HTMLElement>(`[data-term="${CSS.escape(term.toLowerCase())}"]`);
    if (el) {
      el.scrollIntoView({ block: 'center' });
      el.classList.add('flash');
      setTimeout(() => el.classList.remove('flash'), 1400);
    }
  }
}
