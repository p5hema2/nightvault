import { describe, it, expect } from 'vitest';
import { PAIR_COLOR, flow, lanes, route, type BoxGeometry } from '../lib/flow-arrows';

/** A box of the three columns, its rows 22 px apart. */
const box = (left: number, top: number): BoxGeometry => ({
  left,
  right: left + 300,
  top,
  bottom: top + 150,
  rows: [top + 70, top + 92, top + 114],
});

describe('route', () => {
  it('runs straight where both ends are level', () => {
    expect(route(0, 50, 20, 50, 100)).toBe('M0 50H100');
  });

  it('turns down along the lane with rounded corners', () => {
    expect(route(0, 0, 20, 100, 60)).toBe('M0 0H14A6 6 0 0 1 20 6V94A6 6 0 0 0 26 100H60');
  });
});

describe('lanes', () => {
  it('orders lanes so that two branches do not cross', () => {
    // Both go down, b starting lower: with b's lane nearer the sources, a passes b's exit by.
    const x = lanes(['a', 'b'], 100, 20, (id) =>
      id === 'a'
        ? { outs: [{ x: 90, y: 0 }], ins: [{ x: 200, y: 300 }] }
        : { outs: [{ x: 90, y: 100 }], ins: [{ x: 200, y: 400 }] },
    );
    expect(x.b).toBeLessThan(x.a!);
  });
});

describe('flow', () => {
  const boxes = {
    's:/a': box(0, 0),
    's:/b': box(0, 200),
    'x:1': box(400, 0),
    'x:2': box(400, 200),
    'e:1': box(800, 0),
  };

  it('branches a source to each of its sessions, one arrowhead per session', () => {
    const { strokes, heads } = flow(
      boxes,
      [
        {
          source: 's:/a',
          session: 'x:1',
          color: 'blue',
          type: 'Photo',
          sourceType: 'Photo',
          keys: [],
        },
        {
          source: 's:/a',
          session: 'x:2',
          color: 'blue',
          type: 'Photo',
          sourceType: 'Photo',
          keys: [],
        },
      ],
      [],
    );
    expect(strokes).toHaveLength(2);
    expect(new Set(strokes.map((s) => s.lane))).toEqual(new Set(['ss:/a']));
    // Into each session's photo row, just before its edge.
    expect(heads.map((h) => [h.x, h.y])).toEqual([
      [399, 92],
      [399, 292],
    ]);
  });

  it('fans out two sources bringing one type into a session', () => {
    const { heads } = flow(
      boxes,
      [
        {
          source: 's:/a',
          session: 'x:1',
          color: 'blue',
          type: 'Audio',
          sourceType: 'Audio',
          keys: [],
        },
        {
          source: 's:/b',
          session: 'x:1',
          color: 'green',
          type: 'Audio',
          sourceType: 'Audio',
          keys: [],
        },
      ],
      [],
    );
    expect(heads.map((h) => h.y)).toEqual([108, 120]);
  });

  it('merges the sessions of an event into one lane with one arrowhead', () => {
    const { strokes, heads } = flow(
      boxes,
      [],
      [
        { session: 'x:1', event: 'e:1', color: 'pink', keys: ['x:1', 'e:1'] },
        { session: 'x:2', event: 'e:1', color: 'pink', keys: ['x:2', 'e:1'] },
      ],
    );
    expect(strokes).toHaveLength(2);
    expect(heads).toHaveLength(1);
    // The first session lies level with the event: straight in, at its photo row.
    expect(heads[0]).toMatchObject({ x: 799, y: 92 });
    expect(heads[0]!.keys).toEqual(['x:1', 'e:1', 'x:2']);
  });

  it('leaves out a link whose box is not measured', () => {
    const { strokes } = flow(
      boxes,
      [],
      [{ session: 'x:9', event: 'e:1', color: 'pink', keys: [] }],
    );
    expect(strokes).toHaveLength(0);
  });

  it('ties an event to its share folder by a thin grey line without a head (Task-17)', () => {
    const { strokes, heads } = flow(
      { ...boxes, 'h:1': box(1200, 0), 'h:2': box(1200, 200) },
      [],
      [],
      [
        { event: 'e:1', share: 'h:1', keys: ['e:1', 'h:1'] },
        // Its share box not shown (folded): no line.
        { event: 'e:1', share: 'h:9', keys: [] },
      ],
    );
    expect(heads).toHaveLength(0);
    expect(strokes).toHaveLength(1);
    expect(strokes[0]).toMatchObject({ color: PAIR_COLOR, thin: true, keys: ['e:1', 'h:1'] });
    // Level boxes: straight across, from the event's edge to the share's, at the middle row.
    expect(strokes[0]!.d).toBe('M1100 92H1200');
  });
});
