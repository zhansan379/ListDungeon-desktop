import { describe, expect, it } from 'vitest';
import { reuseUnchangedRows, sameRowValue } from '../src/utils/rowIdentity';

interface Row {
  id: string;
  title: string;
  count: number;
}

const rows: Row[] = [
  { id: 'a', title: 'A', count: 1 },
  { id: 'b', title: 'B', count: 2 },
];

describe('reuseUnchangedRows', () => {
  it('returns the previous array when nothing changed', () => {
    const next = rows.map((row) => ({ ...row }));
    expect(reuseUnchangedRows(next, rows, sameRowValue)).toBe(rows);
  });

  it('keeps unchanged rows and swaps only the edited one', () => {
    const [first, second] = rows as [Row, Row];
    const next: Row[] = [
      { ...first },
      { id: second.id, title: 'B2', count: 2 },
    ];
    const merged = reuseUnchangedRows(next, rows, sameRowValue);

    expect(merged).not.toBe(rows);
    expect(merged[0]).toBe(first);
    expect(merged[1]).toBe(next[1]);
  });

  it('detects reordered rows even when the content matches', () => {
    const [first, second] = rows as [Row, Row];
    const next = [second, first];
    const merged = reuseUnchangedRows(next, rows, sameRowValue);

    expect(merged).toEqual(next);
    expect(merged).not.toBe(rows);
  });

  it('handles a first load and empty lists', () => {
    expect(reuseUnchangedRows(rows, [], sameRowValue)).toEqual(rows);
    expect(reuseUnchangedRows([], [], sameRowValue)).toEqual([]);
  });
});

describe('sameRowValue', () => {
  it('compares nested arrays and objects field by field', () => {
    expect(
      sameRowValue(
        { id: 'a', steps: [{ id: 's', done: 1 }] },
        { id: 'a', steps: [{ id: 's', done: 1 }] },
      ),
    ).toBe(true);
    expect(
      sameRowValue(
        { id: 'a', steps: [{ id: 's', done: 1 }] },
        { id: 'a', steps: [{ id: 's', done: 0 }] },
      ),
    ).toBe(false);
  });
});
