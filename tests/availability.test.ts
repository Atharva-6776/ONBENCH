import { describe, expect, it } from 'vitest';
import {
  formatIst,
  istToUtcIso,
  parseSearchParams,
  validateSlot,
} from '../src/domain/availability';

describe('istToUtcIso', () => {
  it('converts India time to UTC', () => {
    expect(istToUtcIso('2026-12-20', '15:30')).toBe('2026-12-20T10:00:00.000Z');
    expect(istToUtcIso('2026-12-20', '00:00')).toBe('2026-12-19T18:30:00.000Z');
  });
  it('rejects malformed or impossible input', () => {
    expect(istToUtcIso('', '10:00')).toBeNull();
    expect(istToUtcIso('2026-12-20', '')).toBeNull();
    expect(istToUtcIso('20-12-2026', '10:00')).toBeNull();
    expect(istToUtcIso('2026-12-20', '24:00')).toBeNull();
    expect(istToUtcIso('2026-12-20', '10:75')).toBeNull();
    expect(istToUtcIso('2026-02-31', '10:00')).toBeNull();
    expect(istToUtcIso('2026-13-01', '10:00')).toBeNull();
  });
});

describe('validateSlot', () => {
  const now = new Date('2026-12-16T05:00:00.000Z');
  const start = '2026-12-18T10:00:00.000Z';

  it('accepts a normal slot', () => {
    expect(validateSlot(start, '2026-12-18T12:00:00.000Z', now)).toBeNull();
    expect(validateSlot(start, '2026-12-18T10:30:00.000Z', now)).toBeNull();
  });
  it('accepts the longest allowed slot', () => {
    expect(validateSlot(start, '2026-12-18T18:00:00.000Z', now)).toBeNull();
  });
  it('rejects a slot longer than 8 hours', () => {
    expect(validateSlot(start, '2026-12-18T18:30:00.000Z', now)).toMatch(/8 hours/);
  });
  it('rejects end before or equal to start', () => {
    expect(validateSlot(start, start, now)).toMatch(/after the start/);
    expect(validateSlot(start, '2026-12-18T09:00:00.000Z', now)).toMatch(/after the start/);
  });
  it('rejects times off the half hour', () => {
    expect(validateSlot('2026-12-18T10:15:00.000Z', '2026-12-18T11:00:00.000Z', now)).toMatch(
      /half hour/
    );
    expect(validateSlot(start, '2026-12-18T11:10:00.000Z', now)).toMatch(/half hour/);
  });
  it('rejects past and just-started slots', () => {
    expect(validateSlot('2026-12-15T10:00:00.000Z', '2026-12-15T11:00:00.000Z', now)).toMatch(
      /future/
    );
    expect(validateSlot('2026-12-16T05:00:00.000Z', '2026-12-16T06:00:00.000Z', now)).toMatch(
      /future/
    );
  });
  it('rejects slots more than 60 days ahead', () => {
    expect(validateSlot('2027-03-01T10:00:00.000Z', '2027-03-01T11:00:00.000Z', now)).toMatch(
      /60 days/
    );
    expect(validateSlot('2027-02-10T10:00:00.000Z', '2027-02-10T11:00:00.000Z', now)).toBeNull();
  });
  it('rejects unparseable values', () => {
    expect(validateSlot('nope', start, now)).toMatch(/valid/);
    expect(validateSlot(start, '', now)).toMatch(/valid/);
  });
});

describe('formatIst', () => {
  it('shows India time', () => {
    const text = formatIst('2026-12-20T10:00:00.000Z');
    expect(text).toMatch(/3:30/);
    expect(text.toLowerCase()).toMatch(/pm/);
  });
  it('does not throw on bad input', () => {
    expect(formatIst('nope')).toBe('unknown time');
  });
});

describe('parseSearchParams', () => {
  it('uses defaults when nothing is given', () => {
    expect(parseSearchParams({})).toEqual({
      skill: null,
      maxRate: null,
      days: 14,
      errors: [],
    });
  });
  it('normalises the skill', () => {
    expect(parseSearchParams({ skill: '  Python ' }).skill).toBe('python');
    expect(parseSearchParams({ skill: '   ' }).skill).toBeNull();
  });
  it('reads numbers', () => {
    const query = parseSearchParams({ maxRate: '1500', days: '30' });
    expect(query.maxRate).toBe(1500);
    expect(query.days).toBe(30);
    expect(query.errors).toEqual([]);
  });
  it('takes the first value when a parameter repeats', () => {
    expect(parseSearchParams({ skill: ['go', 'java'] }).skill).toBe('go');
  });
  it('reports bad numbers and falls back safely', () => {
    const rate = parseSearchParams({ maxRate: '50' });
    expect(rate.maxRate).toBeNull();
    expect(rate.errors).toHaveLength(1);
    expect(parseSearchParams({ maxRate: 'abc' }).errors).toHaveLength(1);
    expect(parseSearchParams({ maxRate: '12.5' }).errors).toHaveLength(1);
    const days = parseSearchParams({ days: '0' });
    expect(days.days).toBe(14);
    expect(days.errors).toHaveLength(1);
    expect(parseSearchParams({ days: '61' }).errors).toHaveLength(1);
  });
  it('rejects a very long skill', () => {
    expect(parseSearchParams({ skill: 'x'.repeat(41) }).errors).toHaveLength(1);
  });
});
