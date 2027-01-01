import { describe, expect, it } from 'vitest';
import { CENTERED, clampView, drawnSize } from '../image-crop';

const wide = { width: 2000, height: 1000 };

describe('image-crop', () => {
  it('covers the frame at zoom 1, whichever way the picture lies', () => {
    expect(drawnSize(wide, 1, CENTERED)).toEqual({ width: 2, height: 1 });
    // A 3:1 frame is 1 wide and 1/3 high: a 2:1 picture fills its width.
    expect(drawnSize(wide, 3, CENTERED)).toEqual({ width: 1, height: 0.5 });
    // On its side it is 1 wide and 2 high in the same frame.
    const turned = drawnSize(wide, 1, { ...CENTERED, turns: 1 });
    expect(turned.height).toBe(1);
    expect(turned.width).toBe(2);
  });

  it('never lets an edge of the picture into the frame', () => {
    expect(clampView(wide, 1, { zoom: 1, turns: 0, x: 9, y: 9 })).toEqual({ zoom: 1, turns: 0, x: 0.5, y: 0 });
    expect(clampView(wide, 1, { zoom: 1, turns: 1, x: 9, y: -9 })).toEqual({ zoom: 1, turns: 1, x: 0, y: -0.5 });
    expect(clampView(wide, 1, { zoom: 0.2, turns: 0, x: 0, y: 0 }).zoom).toBe(1);
    expect(clampView(wide, 1, { zoom: 99, turns: 0, x: 0, y: 0 }).zoom).toBe(4);
  });
});
