import type { JobKind } from '../jobs/plan.ts';

/** Line drawings in a box of 24 × 24, for the page and for the signs in the street. */
export const ICONS: Record<JobKind, string> = {
  delivery: 'M4 8l8-4.4L20 8v8.4L12 21l-8-4.6zM4 8l8 4.6L20 8M12 12.6V21M8 5.8l8 4.5',
  race: 'M6 21V3.8M6 4.4h12.6l-3 4.3 3 4.3H6',
  drift: 'M4 20.5c6.5-.5 2.5-7 8-8.5s2.5-7.5 8-8.5M10.5 20.5c5.5-.8 2.6-5.6 6-7.2 2-.9 2.6-2.4 3.2-4',
  parking: 'M7.5 20.5V4h5.4a4.9 4.9 0 0 1 0 9.8H7.5',
};
const STAR = 'M12 2.6l2.9 6.1 6.7.8-5 4.6 1.4 6.6L12 17.4l-6 3.3 1.4-6.6-5-4.6 6.7-.8z';
const LOCK = 'M7 11V8a5 5 0 0 1 10 0v3M5.5 11h13v9h-13z';

/** The colour of each kind of job, on the page, on the map and in the street. */
export const COLOURS: Record<JobKind, string> = { delivery: '#ffb21a', race: '#4db8ff', drift: '#ff6fae', parking: '#5fd38a' };

export const icon = (kind: JobKind): string => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[kind]}"/></svg>`;
export const badge = (kind: JobKind): string => `<span class="badge" style="--k:${COLOURS[kind]}">${icon(kind)}</span>`;
export const stars = (n: number, of = 3): string =>
  `<span class="stars" role="img" aria-label="${String(n)} of ${String(of)} stars">${Array.from({ length: of }, (_, i) => `<svg viewBox="0 0 24 24" class="${i < n ? 'on' : ''}"><path d="${STAR}"/></svg>`).join('')}</span>`;
export const coin = '<i class="coin" aria-hidden="true"></i>';
export const lock = `<svg class="icon lock" viewBox="0 0 24 24" aria-hidden="true"><path d="${LOCK}"/></svg>`;
