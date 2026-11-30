import { describe, expect, it } from 'vitest';
import { widthGatedRender } from '../src/lib/google-button';

/** A container wired like the real one: every draw changes its size, which notifies the observer again. */
function observedContainer(initialWidth: number) {
  const box = { width: initialWidth };
  const draws: number[] = [];
  const queue: Array<() => void> = [];
  const notify = () => queue.push(onResize);
  const onResize = widthGatedRender(
    () => box.width,
    (width) => {
      draws.push(width);
      notify(); // cleared: height collapses
      notify(); // refilled: height returns
    },
  );
  const run = () => {
    let delivered = 0;
    while (queue.length && delivered < 1000) {
      queue.shift()!();
      delivered += 1;
    }
    return delivered;
  };
  return { box, draws, notify, run };
}

describe('Google button rendering', () => {
  it('settles after one draw instead of looping', () => {
    const c = observedContainer(334);
    c.notify();
    expect(c.run()).toBeLessThan(10);
    expect(c.draws).toEqual([334]);
  });

  it('draws again only when the width changes', () => {
    const c = observedContainer(334);
    c.notify();
    c.run();
    c.box.width = 280;
    c.notify();
    c.run();
    c.notify();
    c.run();
    expect(c.draws).toEqual([334, 280]);
  });

  it('waits for layout, and treats widths that clamp to the same value as unchanged', () => {
    const c = observedContainer(0);
    c.notify();
    c.run();
    expect(c.draws).toEqual([]);
    for (const width of [900, 700, 401, 400.2]) {
      c.box.width = width;
      c.notify();
      c.run();
    }
    expect(c.draws).toEqual([400]);
  });
});
