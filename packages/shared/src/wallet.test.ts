import { describe, expect, it } from 'vitest';
import { approvalsNeeded, envelopeVerdict, merchantFee, postingErrors, roundUp, splitBill, splitCreateSchema, withdrawalState } from './wallet';

describe('ledger', () => {
  it('accepts balanced postings only', () => {
    expect(postingErrors([{ account: 'a', currency: 'USD', amount: -500 }, { account: 'b', currency: 'USD', amount: 500 }])).toEqual([]);
    expect(postingErrors([{ account: 'a', currency: 'USD', amount: -500 }, { account: 'b', currency: 'USD', amount: 400 }])).toEqual(['Posting is off by -100 USD']);
    expect(postingErrors([{ account: 'a', currency: 'USD', amount: -500 }, { account: 'b', currency: 'CDF', amount: 500 }]).length).toBe(2);
    expect(postingErrors([{ account: 'a', currency: 'USD', amount: 0 }, { account: 'b', currency: 'USD', amount: 0 }]).length).toBe(2);
  });
});

describe('round-up', () => {
  it('rounds to the next step', () => {
    expect(roundUp(1_230, 100)).toBe(70);
    expect(roundUp(1_200, 100)).toBe(0);
    expect(roundUp(1_230, 0)).toBe(0);
    expect(roundUp(1_230, 1_000)).toBe(770);
  });
});

describe('envelopes', () => {
  it('warns from 80 % and blocks hard caps', () => {
    expect(envelopeVerdict(0, 10_000, 5_000, true)).toBe('OK');
    expect(envelopeVerdict(5_000, 10_000, 3_000, true)).toBe('WARN');
    expect(envelopeVerdict(9_000, 10_000, 2_000, false)).toBe('WARN');
    expect(envelopeVerdict(9_000, 10_000, 2_000, true)).toBe('BLOCK');
    expect(envelopeVerdict(9_000, 0, 2_000, true)).toBe('OK');
  });
});

describe('merchant fee', () => {
  it('clamps between min and max', () => {
    const f = { bps: 150, min: 10, max: 500 };
    expect(merchantFee(10_000, f)).toBe(150);
    expect(merchantFee(100, f)).toBe(10);
    expect(merchantFee(100_000, f)).toBe(500);
    expect(merchantFee(5, f)).toBe(5);
  });
});

describe('bill split', () => {
  it('always adds up to the total', () => {
    const parts = splitBill(1_000, { W_0001: 1, W_0002: 1, W_0003: 1 });
    expect(Object.values(parts).reduce((a, b) => a + b, 0)).toBe(1_000);
    expect(parts).toEqual({ W_0001: 334, W_0002: 333, W_0003: 333 });
    expect(splitBill(900, { W_0001: 2, W_0002: 1 })).toEqual({ W_0001: 600, W_0002: 300 });
  });
  it('rejects personal identifiers as member keys', () => {
    expect(splitCreateSchema.safeParse({ id: crypto.randomUUID(), currency: 'USD', total: 100, category: 'FOOD', weights: { 'PHONE_NUMBER': 1, W_0002: 1 } }).success).toBe(false);
  });
});

describe('kitty approvals', () => {
  it('counts the needed approvals', () => {
    expect(approvalsNeeded('MAJORITY', 5)).toBe(3);
    expect(approvalsNeeded('MAJORITY', 4)).toBe(3);
    expect(approvalsNeeded('ALL', 4)).toBe(4);
    expect(approvalsNeeded('TWO', 6)).toBe(2);
  });
  it('approves, waits or rejects', () => {
    expect(withdrawalState({ A: true, B: true, C: true }, 5, 'MAJORITY')).toBe('APPROVED');
    expect(withdrawalState({ A: true, B: false }, 5, 'MAJORITY')).toBe('PENDING');
    expect(withdrawalState({ A: true, B: false, C: false, D: false }, 5, 'MAJORITY')).toBe('REJECTED');
    expect(withdrawalState({ A: true, B: false }, 3, 'ALL')).toBe('REJECTED');
  });
});
