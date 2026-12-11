import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import {
  collapseRow,
  flash,
  flashRow,
  highlightNew,
  motionOk,
  takeHighlight,
  useArrived,
} from './feedback';

/** The motion an element is marked with (`data-motion`), or null. */
const motion = (el: Element | null) => el?.getAttribute('data-motion') ?? null;

/** The page's HDS spatial length, as variables.css sets it: a flash holds three of them. */
const spatial = () =>
  document.documentElement.style.setProperty('--hds-motion-spatial-duration', '.4s');

const reduce = (on: boolean) =>
  (window.matchMedia = vi.fn().mockImplementation((media: string) => ({
    matches: on && media.includes('reduce'),
    media,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia);

afterEach(() => {
  vi.useRealTimers();
  delete (window as { matchMedia?: unknown }).matchMedia;
  document.documentElement.removeAttribute('style');
  document.body.innerHTML = '';
});

describe('motionOk', () => {
  it('is false without matchMedia (jsdom) and under reduced motion', () => {
    expect(motionOk()).toBe(false);
    reduce(true);
    expect(motionOk()).toBe(false);
    reduce(false);
    expect(motionOk()).toBe(true);
  });
});

describe('Pause animations (motion pass 2026-11-18)', () => {
  afterEach(() => {
    localStorage.removeItem('rjb_ui_pause_motion');
    document.documentElement.removeAttribute('data-rjb-motion');
  });

  it('motionOk is false while the person has paused animations', async () => {
    const { setMotionPaused } = await import('./motionPref');
    reduce(false);
    expect(motionOk()).toBe(true);
    setMotionPaused(true);
    expect(motionOk()).toBe(false);
    setMotionPaused(false);
    expect(motionOk()).toBe(true);
  });

  it('the choice sets and clears the attribute the CSS reads', async () => {
    const { setMotionPaused } = await import('./motionPref');
    setMotionPaused(true);
    expect(document.documentElement.getAttribute('data-rjb-motion')).toBe('paused');
    setMotionPaused(false);
    expect(document.documentElement.hasAttribute('data-rjb-motion')).toBe(false);
  });

  it('a paused collapse runs its action at once, with no motion on the row', async () => {
    const { setMotionPaused } = await import('./motionPref');
    reduce(false);
    setMotionPaused(true);
    document.body.innerHTML = '<ul><li id="row"><button id="b">Remove</button></li></ul>';
    const then = vi.fn();
    collapseRow(document.getElementById('b'), then);
    expect(then).toHaveBeenCalledTimes(1);
    expect(motion(document.getElementById('row'))).toBeNull();
  });
});

describe('motionMs: a wait is an HDS token length, never a number of its own', () => {
  afterEach(() => document.documentElement.removeAttribute('style'));

  it('reads seconds and milliseconds from the page variables, and is 0 with none', async () => {
    const { motionMs } = await import('./feedback');
    expect(motionMs('productive')).toBe(0);
    document.documentElement.style.setProperty('--hds-motion-productive-duration', '.15s');
    document.documentElement.style.setProperty('--hds-motion-spatial-duration', '400ms');
    expect(motionMs('productive')).toBe(150);
    expect(motionMs('spatial')).toBe(400);
  });

  it('a collapse waits a productive length and a fifth, then runs', async () => {
    reduce(false);
    document.documentElement.style.setProperty('--hds-motion-productive-duration', '.15s');
    document.body.innerHTML = '<ul><li id="row"><button id="b">Remove</button></li></ul>';
    vi.useFakeTimers();
    const then = vi.fn();
    collapseRow(document.getElementById('b'), then);
    vi.advanceTimersByTime(179);
    expect(then).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(then).toHaveBeenCalledTimes(1);
  });
});

describe('flash', () => {
  it('marks the element, then clears the mark after three spatial lengths', () => {
    vi.useFakeTimers();
    spatial();
    const el = document.createElement('div');
    flash(el);
    expect(motion(el)).toBe('flash');
    vi.advanceTimersByTime(1199);
    expect(motion(el)).toBe('flash');
    vi.advanceTimersByTime(1);
    expect(motion(el)).toBeNull();
  });

  it('is a no-op without an element', () => {
    expect(() => flash(null)).not.toThrow();
  });
});

describe('collapseRow', () => {
  const row = () => {
    document.body.innerHTML = '<ul><li><button>Remove</button></li></ul>';
    return document.querySelector('button')!;
  };

  it('collapses the row the action sits in, then runs the action', () => {
    vi.useFakeTimers();
    reduce(false);
    const done = vi.fn();
    const btn = row();
    collapseRow(btn, done);
    expect(motion(btn.closest('li'))).toBe('collapse');
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(done).toHaveBeenCalledOnce();
  });

  it('runs at once under reduced motion: the state changes, nothing moves', () => {
    reduce(true);
    const done = vi.fn();
    const btn = row();
    collapseRow(btn, done);
    expect(done).toHaveBeenCalledOnce();
    expect(motion(btn.closest('li'))).toBeNull();
  });
});

// The collapse never shrinks the row's layout box, so without a glide the rows below jump the
// row's full height in one frame when it goes (motion pass M3, #797). jsdom has no layout, so
// each row's top comes from a table the test moves as rows come and go.
describe('collapseRow glides the rows below into place (M3, #797)', () => {
  const tops = new Map<Element, number>();
  let raf: FrameRequestCallback | null = null;

  const list = (wrapped: boolean) => {
    document.body.innerHTML =
      '<ul>' +
      [1, 2, 3]
        .map(
          (i) =>
            `<li>${wrapped ? '<article>' : ''}<button>Remove ${i}</button>${wrapped ? '</article>' : ''}</li>`,
        )
        .join('') +
      '</ul>';
    const items = [...document.querySelectorAll('li')];
    items.forEach((li, i) => tops.set(li, i * 100));
    return items;
  };

  const setup = () => {
    vi.useFakeTimers();
    reduce(false);
    document.documentElement.style.setProperty('--hds-motion-productive-duration', '.15s');
    spatial();
    tops.clear();
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      return { top: tops.get(this) ?? 0 } as DOMRect;
    });
    raf = null;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      raf = cb;
      return 0;
    });
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('puts the rows below back where they sat, then releases them on the spatial token', () => {
    setup();
    const items = list(false);
    const done = vi.fn(() => {
      items[0].remove();
      tops.set(items[1], 0);
      tops.set(items[2], 100);
    });
    collapseRow(items[0].querySelector('button'), done);
    vi.advanceTimersByTime(180); // the collapse's productive length and a fifth
    expect(done).toHaveBeenCalledOnce();
    expect(raf).not.toBeNull();
    raf!(0);
    for (const li of [items[1], items[2]]) {
      expect(li.style.transition).toContain('var(--hds-motion-spatial-duration)');
      expect(li.style.transition).toContain('var(--hds-motion-productive-easing)');
      expect(li.style.transform).toBe('');
    }
    vi.advanceTimersByTime(400); // one spatial length: the inline transition is cleared
    for (const li of [items[1], items[2]]) expect(li.style.transition).toBe('');
  });

  it('climbs a wrapper that holds only the row (a Review card in its <li>)', () => {
    setup();
    const items = list(true);
    const done = vi.fn(() => {
      items[0].remove();
      tops.set(items[1], 0);
      tops.set(items[2], 100);
    });
    collapseRow(items[0].querySelector('button'), done);
    vi.advanceTimersByTime(180);
    raf!(0);
    expect(items[1].style.transition).toContain('var(--hds-motion-spatial-duration)');
    expect(items[2].style.transition).toContain('var(--hds-motion-spatial-duration)');
  });

  it('leaves the rows below still when the removal moves nothing', () => {
    setup();
    const items = list(false);
    collapseRow(items[0].querySelector('button'), vi.fn());
    vi.advanceTimersByTime(180);
    raf!(0);
    for (const li of [items[1], items[2]]) {
      expect(li.style.transition).toBe('');
      expect(li.style.transform).toBe('');
    }
  });

  it('the last row has nothing below it to glide', () => {
    setup();
    const items = list(false);
    const done = vi.fn(() => items[2].remove());
    collapseRow(items[2].querySelector('button'), done);
    vi.advanceTimersByTime(180);
    expect(done).toHaveBeenCalledOnce();
    expect(raf).toBeNull();
  });
});

// The desktop Pipeline is an HDS Table: a div grid whose rows are `role="row"` with
// `display: contents`, so a row has no box of its own and its cells are what can move.
describe('a table row with no box (HDS Table)', () => {
  const gridRow = () => {
    document.body.innerHTML =
      '<div role="table"><div role="row" style="display: contents">' +
      '<div role="cell">Clinical Systems Analyst</div>' +
      '<div role="cell"><button>More actions</button></div>' +
      '</div></div>';
    return {
      btn: document.querySelector('button')!,
      cells: [...document.querySelectorAll('[role="cell"]')],
      row: document.querySelector('[role="row"]')!,
    };
  };

  it('flashRow flashes every cell of the row the action sits in', () => {
    vi.useFakeTimers();
    spatial();
    const { btn, cells, row } = gridRow();
    flashRow(btn);
    for (const cell of cells) expect(motion(cell)).toBe('flash');
    expect(motion(row)).toBeNull();
    vi.advanceTimersByTime(2000);
    for (const cell of cells) expect(motion(cell)).toBeNull();
  });

  // Starring floats the row to the top, and the move changes the cells' divider class: React
  // rewrites a className it owns, so the mark lives in an attribute React never renders.
  it("a re-render that rewrites the cells' className keeps the flash", () => {
    const { btn, cells } = gridRow();
    flashRow(btn);
    for (const cell of cells) cell.className = 'moved';
    for (const cell of cells) expect(motion(cell)).toBe('flash');
  });

  it('collapseRow collapses every cell, then runs the action', () => {
    vi.useFakeTimers();
    reduce(false);
    const done = vi.fn();
    const { btn, cells } = gridRow();
    collapseRow(btn, done);
    for (const cell of cells) expect(motion(cell)).toBe('collapse');
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(done).toHaveBeenCalledOnce();
  });
});

describe('highlightNew', () => {
  it('hands the key to the one item that asks for it, once', () => {
    highlightNew('doc-2');
    expect(takeHighlight('doc-1')).toBe(false);
    expect(takeHighlight('doc-2')).toBe(true);
    expect(takeHighlight('doc-2')).toBe(false);
  });
});

describe('useArrived (v1.5 motion, #279)', () => {
  const view = (on: boolean, key = 'a') =>
    renderHook((p: { on: boolean; k: string }) => useArrived(p.on, p.k), {
      initialProps: { on, k: key },
    });

  it('stays still for a state that was already on when the view opened', () => {
    expect(view(true).result.current).toBe(false);
  });

  it('arrives when the state turns on, and not when it turns off again', () => {
    const v = view(false);
    v.rerender({ on: true, k: 'a' });
    expect(v.result.current).toBe(true);
    v.rerender({ on: true, k: 'a' }); // a re-render keeps it (the class stays, no restart)
    expect(v.result.current).toBe(true);
    v.rerender({ on: false, k: 'a' });
    expect(v.result.current).toBe(false);
  });

  it('starts over when the key moves to another item (the Apply pager)', () => {
    const v = view(false);
    v.rerender({ on: true, k: 'a' });
    v.rerender({ on: true, k: 'b' });
    expect(v.result.current).toBe(false);
  });
});
