import { describe, it, expect } from 'vitest';
import {
  QUOTE_VALIDITY_DAYS,
  OFFER_RESPONSE_HOURS,
  MATCHING_DEADLINE_HOURS,
  REVIEW_WINDOW_DAYS,
  CHANGE_ROUNDS,
  HOLDBACK_DAYS,
} from '../src/config/rules';

describe('rules constants', () => {
  it('QUOTE_VALIDITY_DAYS is 7', () => {
    expect(QUOTE_VALIDITY_DAYS).toBe(7);
  });
  it('OFFER_RESPONSE_HOURS is 24', () => {
    expect(OFFER_RESPONSE_HOURS).toBe(24);
  });
  it('MATCHING_DEADLINE_HOURS is 72', () => {
    expect(MATCHING_DEADLINE_HOURS).toBe(72);
  });
  it('REVIEW_WINDOW_DAYS is 5', () => {
    expect(REVIEW_WINDOW_DAYS).toBe(5);
  });
  it('CHANGE_ROUNDS is 2', () => {
    expect(CHANGE_ROUNDS).toBe(2);
  });
  it('HOLDBACK_DAYS is 3', () => {
    expect(HOLDBACK_DAYS).toBe(3);
  });
});
