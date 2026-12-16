import { $, h } from './dom';

// Loading is a centered card over a lightly dimmed map (the map stays usable:
// parcel outlines draw before the numbers arrive). Notices and errors after
// load use the small pill at the top.
export const status = {
  show(message: string, detail?: string) {
    const el = $('status');
    el.className = 'status card loading';
    el.setAttribute('aria-busy', 'true');
    el.replaceChildren(
      h('span', { class: 'spinner', 'aria-hidden': 'true' }),
      h('span', { class: 'status-text' }, h('b', {}, message), detail ? h('small', {}, detail) : null),
    );
  },
  done() {
    const el = $('status');
    el.removeAttribute('aria-busy');
    el.classList.add('done');
  },
  error(message: string, retry?: () => void) {
    const el = $('status');
    el.className = 'status card loading error';
    el.removeAttribute('aria-busy');
    el.replaceChildren(h('span', { class: 'status-text' }, h('b', {}, message)));
    if (retry) el.append(h('button', { class: 'btn small', type: 'button', onclick: retry }, 'Retry'));
  },
  notice(message: string, action: string, run: () => void) {
    const el = $('status');
    el.className = 'status card';
    el.removeAttribute('aria-busy');
    el.replaceChildren(h('span', {}, message), h('button', { class: 'btn small primary', type: 'button', onclick: run }, action));
  },
};
