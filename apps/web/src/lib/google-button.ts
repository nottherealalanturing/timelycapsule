// GSI's own documented range — passing a value outside it is a silent no-op
// on Google's side (the button falls back to some internal default), so the
// measured width is clamped here rather than handed through raw.
export const GSI_MIN_WIDTH = 200;
export const GSI_MAX_WIDTH = 400;

/**
 * Returns a function to call on every resize notification. It draws only when
 * the width Google would be given actually changes.
 *
 * The width check is the whole point: drawing the button changes the
 * container's height (cleared, then refilled), which makes ResizeObserver fire
 * again. Redrawing on every notification therefore never stops — the live site
 * re-inserted Google's iframe about seven times a second.
 */
export function widthGatedRender(measure: () => number, draw: (width: number) => void): () => void {
  let drawnWidth: number | null = null;
  return () => {
    const measured = measure();
    if (!(measured > 0)) return; // not laid out yet
    const width = Math.round(Math.min(GSI_MAX_WIDTH, Math.max(GSI_MIN_WIDTH, measured)));
    if (width === drawnWidth) return;
    drawnWidth = width;
    draw(width);
  };
}
