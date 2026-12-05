import { z } from 'zod';
import { allocate, applyBps, CURRENCY_CODES, type CurrencyCode } from './money';
import { codeSchema, idSchema } from './sync';

/* ------------------------------------------------------------------ *
 * Double-entry ledger                                                 *
 * ------------------------------------------------------------------ */

export interface PostingLine {
  account: string;
  currency: CurrencyCode;
  /** Signed minor units: negative leaves the account, positive enters it. */
  amount: number;
}

/** Every posting must net to zero in each currency and contain no zero or fractional lines. */
export function postingErrors(lines: PostingLine[]): string[] {
  const errors: string[] = [];
  if (lines.length < 2) errors.push('A posting needs at least two lines');
  const sums = new Map<string, number>();
  for (const l of lines) {
    if (!Number.isSafeInteger(l.amount) || l.amount === 0) errors.push(`Line for ${l.account} must be a non-zero whole amount`);
    sums.set(l.currency, (sums.get(l.currency) ?? 0) + l.amount);
  }
  for (const [cur, sum] of sums) if (sum !== 0) errors.push(`Posting is off by ${sum} ${cur}`);
  return errors;
}

export const accountId = (owner: string, currency: CurrencyCode, kind: 'MAIN' | 'SAVINGS' | 'FEES' | 'FLOAT' = 'MAIN') => `${owner}:${currency}:${kind}`;

/* ------------------------------------------------------------------ *
 * Round-up savings                                                    *
 * ------------------------------------------------------------------ */

/** Spare change to the next multiple of `step` (0 when off or already round). */
export function roundUp(amount: number, step: number): number {
  if (step <= 0) return 0;
  const r = amount % step;
  return r === 0 ? 0 : step - r;
}

export const ROUND_UP_STEPS = [0, 100, 500, 1_000] as const;

/* ------------------------------------------------------------------ *
 * Spending envelopes                                                  *
 * ------------------------------------------------------------------ */

export const CATEGORIES = ['FOOD', 'TRANSPORT', 'HOUSING', 'SCHOOL', 'HEALTH', 'FAMILY', 'FUN', 'OTHER'] as const;
export type Category = (typeof CATEGORIES)[number];

export type EnvelopeVerdict = 'OK' | 'WARN' | 'BLOCK';

/** Warn from 80 % of the cap; a hard envelope blocks a payment that would pass the cap. */
export function envelopeVerdict(spent: number, cap: number, amount: number, hard: boolean): EnvelopeVerdict {
  if (cap <= 0) return 'OK';
  const after = spent + amount;
  if (after > cap) return hard ? 'BLOCK' : 'WARN';
  return after * 10 >= cap * 8 ? 'WARN' : 'OK';
}

export const monthOf = (iso: string) => iso.slice(0, 7);

/* ------------------------------------------------------------------ *
 * Merchant payments                                                   *
 * ------------------------------------------------------------------ */

export interface MerchantFee {
  bps: number;
  min: number;
  max: number;
}

/** The merchant pays the fee; the payer pays exactly the price. */
export function merchantFee(amount: number, f: MerchantFee): number {
  return Math.min(f.max, Math.max(f.min, applyBps(amount, f.bps)), amount);
}

/* ------------------------------------------------------------------ *
 * Bill splitting                                                      *
 * ------------------------------------------------------------------ */

/**
 * Split a bill by weights (1 = one equal share). Parts always add up to the
 * total; leftover cents go to the largest remainders.
 */
export function splitBill(total: number, weights: Record<string, number>): Record<string, number> {
  const members = Object.keys(weights).sort();
  if (!members.length) throw new RangeError('Nobody to split with');
  const parts = allocate(total, members.map((m) => weights[m]!));
  return Object.fromEntries(members.map((m, i) => [m, parts[i]!]));
}

/* ------------------------------------------------------------------ *
 * Group kitties                                                       *
 * ------------------------------------------------------------------ */

export const APPROVAL_RULES = ['MAJORITY', 'ALL', 'TWO'] as const;
export type ApprovalRule = (typeof APPROVAL_RULES)[number];

/** Approvals needed for a withdrawal. The requester counts as one approval. */
export function approvalsNeeded(rule: ApprovalRule, members: number): number {
  if (rule === 'ALL') return members;
  if (rule === 'TWO') return Math.min(2, members);
  return Math.floor(members / 2) + 1;
}

export function withdrawalState(votes: Record<string, boolean>, members: number, rule: ApprovalRule): 'PENDING' | 'APPROVED' | 'REJECTED' {
  const need = approvalsNeeded(rule, members);
  const yes = Object.values(votes).filter(Boolean).length;
  const no = Object.values(votes).length - yes;
  if (yes >= need) return 'APPROVED';
  if (members - no < need) return 'REJECTED';
  return 'PENDING';
}

/* ------------------------------------------------------------------ *
 * Command payloads                                                    *
 * ------------------------------------------------------------------ */

export const memberCodeSchema = z.string().regex(/^W_[0-9A-Z]{4,12}$/, 'Wallet codes look like W_0001 (no names or phone numbers)');
export const currencySchema = z.enum(CURRENCY_CODES as [CurrencyCode, ...CurrencyCode[]]);
const amountSchema = z.number().int().positive().max(1_000_000_000_00);

export const sendSchema = z.object({ id: idSchema, to: memberCodeSchema, currency: currencySchema, amount: amountSchema, category: z.enum(CATEGORIES) });
export const merchantPaySchema = z.object({ id: idSchema, merchantCode: z.string().regex(/^M_[0-9A-Z]{3,12}$/), currency: currencySchema, amount: amountSchema, category: z.enum(CATEGORIES) });
export const topUpSchema = z.object({ id: idSchema, currency: currencySchema, amount: amountSchema });
export const kittyCreateSchema = z.object({
  code: z.string().regex(/^K_[0-9A-Z]{4,12}$/),
  label: z.string().regex(/^[A-Z0-9_ ]{1,40}$/, 'Use an upper-case label such as SCHOOL_TRIP'),
  currency: currencySchema,
  members: z.array(memberCodeSchema).min(2).max(30),
  rule: z.enum(APPROVAL_RULES),
});
export const contributeSchema = z.object({ id: idSchema, kittyCode: codeSchema, amount: amountSchema });
export const withdrawRequestSchema = z.object({ id: idSchema, kittyCode: codeSchema, amount: amountSchema, toMember: memberCodeSchema, purpose: z.enum(CATEGORIES) });
export const voteSchema = z.object({ withdrawalId: idSchema, approve: z.boolean() });
export const splitCreateSchema = z.object({
  id: idSchema,
  currency: currencySchema,
  total: amountSchema,
  category: z.enum(CATEGORIES),
  weights: z.record(memberCodeSchema, z.number().int().min(1).max(10)).refine((w) => Object.keys(w).length >= 2 && Object.keys(w).length <= 20, 'Split between 2 and 20 people'),
});
export const settleSchema = z.object({ id: idSchema, splitId: idSchema });
export const envelopeSchema = z.object({ category: z.enum(CATEGORIES), currency: currencySchema, monthlyCap: z.number().int().min(0), hard: z.boolean() });
export const roundUpSchema = z.object({ step: z.number().int().refine((n) => (ROUND_UP_STEPS as readonly number[]).includes(n), 'Unsupported step') });
export const savingsMoveSchema = z.object({ id: idSchema, currency: currencySchema, amount: amountSchema, direction: z.enum(['TO_SAVINGS', 'TO_MAIN']) });
