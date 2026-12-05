import { describe, expect, it } from 'vitest';
import { apply, IDENTITY_QUAD, invert3, isConvex, parseQuad, squareToQuad, type Quad } from '../src/core/homography';

const close = (a: number[], b: number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 9));

describe('homography', () => {
  it('maps unit-square corners onto the quad corners', () => {
    const q: Quad = [[0.1, 0.05], [0.92, 0.12], [0.85, 0.9], [0.05, 0.8]];
    const h = squareToQuad(q);
    const square = [[0, 0], [1, 0], [1, 1], [0, 1]] as const;
    square.forEach((p, i) => close(apply(h, [p[0], p[1]]), q[i]));
  });

  it('inverse round-trips interior points', () => {
    const q: Quad = [[0.2, 0.1], [0.9, 0.05], [0.95, 0.95], [0.1, 0.85]];
    const h = squareToQuad(q);
    const inv = invert3(h)!;
    close(apply(inv, apply(h, [0.3, 0.7])), [0.3, 0.7]);
  });

  it('identity quad gives identity mapping', () => {
    close(apply(squareToQuad(IDENTITY_QUAD), [0.25, 0.6]), [0.25, 0.6]);
  });

  it('rejects degenerate, self-intersecting and malformed quads', () => {
    expect(isConvex([[0, 0], [1, 0], [0, 1], [1, 1]])).toBe(false); // bow-tie
    expect(isConvex([[0, 0], [1, 0], [1, 0], [0, 1]])).toBe(false); // repeated point
    expect(parseQuad([[0, 0], [1, 0], [1, 1]])).toBeNull();
    expect(parseQuad([[0, 0], [1, 0], [1, 'x'], [0, 1]])).toBeNull();
    expect(parseQuad([[0, 0], [1, 0], [1, 1], [0, 1]])).toEqual(IDENTITY_QUAD);
  });
});
