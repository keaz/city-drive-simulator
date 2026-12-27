import { clock, type Job, thousands } from '../jobs/plan.ts';
import type { Best, Reward } from '../jobs/progress.ts';
import type { Result } from '../jobs/run.ts';
import type { Chain } from '../jobs/skills.ts';
import { badge, coin, stars } from './icons.ts';
import { el } from './hud.ts';

/** What the bar at the top shows during a job. */
export interface Task {
  /** What to do now. */
  line: string;
  /** The large number: time or points. */
  main: string;
  /** Next to it: goods, gates, chain. */
  side: string;
  /** Time is running out, or something broke. */
  hot: boolean;
}

/** A result as people say it: points, or minutes and seconds. */
export function said(job: Job, value: number): string {
  if (job.kind === 'drift') return `${thousands(value)} points`;
  return value < 60 ? `${value.toFixed(1)} s` : `${clock(value)}.${String(Math.floor((value * 10) % 10))}`;
}

/** Writes only what has changed, because the page is laid out again after every change. */
function write(e: HTMLElement, html: string): void {
  if (e.dataset['is'] === html) return;
  e.dataset['is'] = html;
  e.innerHTML = html;
}

/** Everything about jobs on the screen while driving. */
export class JobPanel {
  private readonly root = el('div', 'jobs');
  private readonly purse = el('div', 'purse');
  private readonly task = el('div', 'task', '<span class="what"></span><b></b><span class="side"></span>');
  private readonly count = el('div', 'count');
  private readonly card = el('div', 'card');
  private readonly tips = el('div', 'tips');
  private readonly chain = el('div', 'chain', '<small></small><b></b><i></i><u></u>');
  private readonly what: HTMLElement;
  private readonly main: HTMLElement;
  private readonly side: HTMLElement;
  private shown = '';
  onAgain: () => void = () => undefined;
  onNext: () => void = () => undefined;

  constructor(parent: HTMLElement) {
    this.what = this.task.querySelector('.what')!;
    this.main = this.task.querySelector('b')!;
    this.side = this.task.querySelector('.side')!;
    this.card.setAttribute('role', 'status');
    this.root.append(this.purse, this.task, this.chain, this.count, this.tips, this.card);
    parent.append(this.root);
  }

  setPurse(coins: number, level: number, have: number, missing: number | null): void {
    const next = missing === null ? 'Top level' : `${String(missing)} more ${missing === 1 ? 'star' : 'stars'} to level ${String(level + 1)}`;
    write(this.purse, `<div><b>Level ${String(level)}</b>${stars(1, 1)}<span>${String(have)}</span>${coin}<span>${thousands(coins)}</span></div><small>${next}</small>`);
  }

  setTask(job: Pick<Job, 'kind' | 'name'> | null, t?: Task): void {
    this.task.classList.toggle('on', !!job);
    if (!job || !t) return;
    write(this.what, `${badge(job.kind)}<span><strong>${job.name}</strong><small>${t.line}</small></span>`);
    write(this.main, t.main);
    write(this.side, t.side);
    this.task.classList.toggle('hot', t.hot);
  }

  /** The skill chain: its last skill, the points, what they are multiplied by and the time that is left. */
  setChain(c: Chain | null): void {
    this.chain.classList.toggle('on', !!c);
    if (!c) return;
    const [name, points, times, left] = this.chain.children as unknown as HTMLElement[];
    write(name!, c.name);
    write(points!, thousands(c.points));
    write(times!, `×${String(c.times)}`);
    left!.style.transform = `scaleX(${Math.max(0, c.left).toFixed(2)})`;
  }

  /** Large number in the middle, before the start. */
  setCount(text: string): void {
    if (this.count.textContent === text) return;
    this.count.textContent = text;
    this.count.classList.remove('beat');
    if (!text) return;
    void this.count.offsetWidth; // starts the animation again
    this.count.classList.add('beat');
  }

  private open(key: string, html: string, last = false): boolean {
    const fresh = this.shown !== key;
    if (fresh) {
      this.shown = key;
      this.card.innerHTML = html;
      this.card.classList.toggle('end', last);
    }
    this.card.classList.add('on');
    return fresh;
  }
  close(): void {
    this.card.classList.remove('on');
    this.shown = '';
  }

  /** Card of a job whose ring is near, with the stars won so far and the best result. `fill` grows from 0 to 1 while the car stands in the ring. */
  offer(job: Job, got: number, best: Best | null, inside: boolean, fill: number): void {
    const head = `<header>${badge(job.kind)}<h2>${job.name}</h2><span class="pay">${coin}${thousands(job.pay)}</span></header><p>${job.text}</p>`;
    if (!job.fits) {
      this.open(`offer ${job.key}`, head);
      return;
    }
    this.open(
      `offer ${job.key}`,
      `${head}
       <ul>${job.goals.map((g, i) => `<li>${stars(i < got ? 1 : 0, 1)}${g}</li>`).join('')}</ul>
       ${best ? `<p class="best">Best so far: ${said(job, best.best)}</p>` : ''}
       <div class="stop"><i></i><span></span></div>`,
    );
    this.card.classList.toggle('in', inside);
    this.card.querySelector<HTMLElement>('.stop i')!.style.transform = `scaleX(${fill.toFixed(3)})`;
    write(this.card.querySelector<HTMLElement>('.stop span')!, inside ? 'Stop to start' : 'Stop in the ring to start');
  }

  /** The result. `more`: there is another job to go to. */
  end(job: Job, r: Result, reward: Reward, opened: number, more: boolean, order: readonly string[] = []): void {
    const extra = [
      reward.record && r.ok ? '<em>New best</em>' : '',
      reward.level ? `<em>Level ${String(reward.level)}${opened ? `: ${String(opened)} new ${opened === 1 ? 'job' : 'jobs'} on the map` : ''}</em>` : '',
    ].join('');
    this.open(
      `end ${job.id} ${String(performance.now())}`,
      `<header>${badge(job.kind)}<h2>${r.text}</h2>${reward.coins ? `<span class="pay">+${thousands(reward.coins)}${coin}</span>` : ''}</header>
       <div class="score">${stars(r.stars)}${r.ok || job.kind === 'drift' ? `<b>${said(job, r.value)}</b>` : ''}</div>
       ${extra ? `<p class="news">${extra}</p>` : ''}
       ${order.length ? `<ol class="order">${order.map((n) => `<li${n === 'You' ? ' class="me"' : ''}>${n}</li>`).join('')}</ol>` : ''}
       <ul>${job.goals.map((g, i) => `<li class="${r.goals[i] ? '' : 'missed'}">${stars(r.goals[i] ? 1 : 0, 1)}${g}</li>`).join('')}</ul>
       <footer><button class="again">Again <kbd>Enter</kbd></button><button class="next">${more ? 'Next job <kbd>J</kbd>' : 'Drive on'}</button></footer>`,
      true,
    );
    this.card.querySelector<HTMLButtonElement>('.again')!.onclick = () => this.onAgain();
    this.card.querySelector<HTMLButtonElement>('.next')!.onclick = () => this.onNext();
  }

  /** A short line that rises and fades, for coins in free drive. */
  tip(text: string, coins = 0): void {
    const t = el('div', '', `${coins ? `<b>+${String(coins)}${coin}</b>` : ''}${text}`);
    this.tips.append(t);
    while (this.tips.children.length > 3) this.tips.firstElementChild!.remove();
    setTimeout(() => t.remove(), 2400);
  }
}
