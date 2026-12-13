import { describe, expect, it } from 'vitest';
import {
  CONFIRMATION_WINDOW_HOURS,
  DAY_BLOCK_MINUTES,
  DISPUTE_WINDOW_HOURS,
  FREE_CANCELLATION_HOURS,
  HOLDBACK_HOURS,
  PAYMENT_WINDOW_HOURS,
  PLATFORM_FEE_PERCENT,
  RESPONSE_HOURS,
  SESSION_LENGTHS_MINUTES,
} from '../src/config/rules';

describe('rules constants', () => {
  it('RESPONSE_HOURS is 24', () => {
    expect(RESPONSE_HOURS).toBe(24);
  });
  it('PAYMENT_WINDOW_HOURS is 24', () => {
    expect(PAYMENT_WINDOW_HOURS).toBe(24);
  });
  it('FREE_CANCELLATION_HOURS is 24', () => {
    expect(FREE_CANCELLATION_HOURS).toBe(24);
  });
  it('CONFIRMATION_WINDOW_HOURS is 24', () => {
    expect(CONFIRMATION_WINDOW_HOURS).toBe(24);
  });
  it('HOLDBACK_HOURS is 24', () => {
    expect(HOLDBACK_HOURS).toBe(24);
  });
  it('DISPUTE_WINDOW_HOURS is 24', () => {
    expect(DISPUTE_WINDOW_HOURS).toBe(24);
  });
  it('PLATFORM_FEE_PERCENT is 15', () => {
    expect(PLATFORM_FEE_PERCENT).toBe(15);
  });
  it('SESSION_LENGTHS_MINUTES is [30, 60, 90, 120]', () => {
    expect(SESSION_LENGTHS_MINUTES).toEqual([30, 60, 90, 120]);
  });
  it('DAY_BLOCK_MINUTES is 480', () => {
    expect(DAY_BLOCK_MINUTES).toBe(480);
  });
});
