import type { Job } from '../jobs/plan.ts';
import type { Progress } from '../jobs/progress.ts';
import { el } from './hud.ts';
import { badge, lock, stars } from './icons.ts';
import { said } from './jobPanel.ts';

/** All jobs with their results. A click shows the way to one. */
export class JobList {
  readonly root = el('div', 'list');
  private readonly progress: Progress;
  onGuide: (job: Job) => void = () => undefined;

  constructor(progress: Progress) {
    this.progress = progress;
  }

  fill(list: readonly Job[], wanted: Job | null): void {
    const { stars: have, missing, level } = this.progress;
    const head = el('p', 'money', `<b>Level ${String(level)}</b> ${stars(1, 1)} ${String(have)} of ${String(list.length * 3)}${missing === null ? '' : `, ${String(missing)} more to level ${String(level + 1)}`}`);
    const rows = list.filter((j) => this.progress.open(j)).map((j) => {
      const best = this.progress.best(j.key);
      const got = this.progress.starsOf(j.id);
      const how = !j.fits ? 'Needs a smaller vehicle' : best ? said(j, best.best) : got ? 'New for this vehicle' : 'Not done yet';
      const b = el('button', 'job', `${badge(j.kind)}<span><strong>${j.name}</strong><small>${j.area ? `${j.area}. ` : ''}${how}</small></span>${stars(got)}<em>${!j.fits ? '' : j === wanted ? 'On the way' : 'Show way'}</em>`);
      b.setAttribute('aria-pressed', String(j === wanted));
      b.disabled = !j.fits;
      b.onclick = () => this.onGuide(j);
      return b;
    });
    // What the next level opens, and all that comes after it.
    const closed = list.filter((j) => !this.progress.open(j));
    const [soon, later] = [closed.filter((j) => j.level === level + 1).length, closed.filter((j) => j.level > level + 1).length];
    const locked = [soon ? `Level ${String(level + 1)}: ${String(soon)} more jobs` : '', later ? `Higher levels: ${String(later)} more jobs` : ''].filter(Boolean).map((t) => el('p', 'later', lock + t));
    this.root.replaceChildren(head, ...rows, ...locked);
  }
}
