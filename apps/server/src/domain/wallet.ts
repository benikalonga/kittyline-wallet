import {
  accountId, contributeSchema, envelopeSchema, envelopeVerdict, kittyCreateSchema, merchantFee, merchantPaySchema, roundUp, roundUpSchema,
  savingsMoveSchema, sendSchema, settleSchema, splitBill, splitCreateSchema, topUpSchema, voteSchema, withdrawRequestSchema, withdrawalState,
  type ApprovalRule, type CurrencyCode, type PostingLine,
} from '@kittyline/shared';
import { parseJson, type Conn } from '../db/pool';
import { DomainError, NotFoundError, invariant } from '../errors';
import type { RequestContext } from '../http/context';
import type { Change, CommandRegistry } from '../sync/engine';
import { accountChanges, ensureAccount, fanOut, post, txnChanges } from './ledger';

export const ROLES = { MEMBER: 'MEMBER' } as const;

/** The acting wallet is the device's first scope; the gateway guarantees it belongs to the actor. */
async function me(conn: Conn, ctx: RequestContext): Promise<{ code: string; roundUpStep: number }> {
  if (!ctx.roles.includes(ROLES.MEMBER)) throw new DomainError('Requires role MEMBER', 'FORBIDDEN');
  const code = ctx.scopes[0];
  if (!code || !code.startsWith('W_')) throw new DomainError('Device is not scoped to a wallet', 'FORBIDDEN');
  const [m] = await conn.query('SELECT * FROM members WHERE code = ? FOR UPDATE', [code]);
  if (!m) throw new NotFoundError(`Wallet ${code}`);
  return { code, roundUpStep: Number(m.round_up_step) };
}

async function memberExists(conn: Conn, code: string): Promise<void> {
  const [m] = await conn.query('SELECT code FROM members WHERE code = ?', [code]);
  if (!m) throw new NotFoundError(`Wallet ${code}`);
}

const monthStart = () => new Date().toISOString().slice(0, 7) + '-01';

async function spentThisMonth(conn: Conn, member: string, category: string, currency: string): Promise<number> {
  const [r] = await conn.query(
    "SELECT CAST(COALESCE(SUM(amount), 0) AS SIGNED) AS s FROM ledger_txns WHERE from_code = ? AND category = ? AND currency = ? AND kind IN ('SEND', 'MERCHANT', 'SPLIT_SETTLE') AND created_at >= ?",
    [member, category, currency, monthStart()],
  );
  return Number(r.s);
}

async function envelopeChange(conn: Conn, member: string, category: string, currency: string): Promise<Change | null> {
  const [e] = await conn.query('SELECT * FROM envelopes WHERE member_code = ? AND category = ? AND currency = ?', [member, category, currency]);
  if (!e) return null;
  const id = `${member}:${category}:${currency}`;
  return { entity: 'envelope', id, scope: member, data: { id, category, currency, monthlyCap: Number(e.monthly_cap), hard: !!e.hard, spent: await spentThisMonth(conn, member, category, currency), month: monthStart().slice(0, 7) } };
}

/** Envelope check before an outgoing payment; hard caps reject it. */
async function checkEnvelope(conn: Conn, member: string, category: string, currency: string, amount: number): Promise<void> {
  const [e] = await conn.query('SELECT monthly_cap, hard FROM envelopes WHERE member_code = ? AND category = ? AND currency = ?', [member, category, currency]);
  if (!e) return;
  const verdict = envelopeVerdict(await spentThisMonth(conn, member, category, currency), Number(e.monthly_cap), amount, !!e.hard);
  invariant(verdict !== 'BLOCK', `This payment would go over your ${category} envelope`);
}

/** Lines that move spare change to savings, when round-up is on. */
async function roundUpLines(conn: Conn, member: string, currency: CurrencyCode, amount: number, step: number): Promise<{ lines: PostingLine[]; spare: number }> {
  const spare = roundUp(amount, step);
  if (!spare) return { lines: [], spare: 0 };
  const main = accountId(member, currency);
  const [a] = await conn.query('SELECT balance FROM ledger_accounts WHERE id = ?', [main]);
  if (!a || Number(a.balance) < amount + spare) return { lines: [], spare: 0 }; // skip round-up rather than fail the payment
  const savings = await ensureAccount(conn, 'MEMBER', member, currency, 'SAVINGS');
  return { lines: [{ account: main, currency, amount: -spare }, { account: savings, currency, amount: spare }], spare };
}

async function kittyOf(conn: Conn, code: string, member: string) {
  const [k] = await conn.query('SELECT * FROM kitties WHERE code = ? FOR UPDATE', [code]);
  if (!k) throw new NotFoundError(`Kitty ${code}`);
  const members = (await conn.query('SELECT member_code FROM kitty_members WHERE kitty_code = ?', [code])).map((r: { member_code: string }) => r.member_code);
  invariant(members.includes(member), `You are not a member of ${code}`);
  return { k, members };
}

async function withdrawalChanges(conn: Conn, id: string): Promise<Change[]> {
  const [w] = await conn.query('SELECT * FROM kitty_withdrawals WHERE id = ?', [id]);
  return fanOut(conn, [w.kitty_code], { entity: 'withdrawal', id, data: { id, kittyCode: w.kitty_code, amount: Number(w.amount), toMember: w.to_member, purpose: w.purpose, requestedBy: w.requested_by, votes: parseJson(w.votes), status: w.status } });
}

async function splitChanges(conn: Conn, id: string): Promise<Change[]> {
  const [s] = await conn.query('SELECT * FROM splits WHERE id = ?', [id]);
  const parts = await conn.query('SELECT member_code, amount, settled_txn FROM split_parts WHERE split_id = ?', [id]);
  const data = { id, creditor: s.creditor, currency: s.currency, total: Number(s.total), category: s.category, createdAt: s.created_at, parts: parts.map((p: { member_code: string; amount: number; settled_txn: string | null }) => ({ member: p.member_code, amount: Number(p.amount), settled: !!p.settled_txn })) };
  const audience = [s.creditor, ...parts.map((p: { member_code: string }) => p.member_code)];
  return [...new Set<string>(audience)].map((scope) => ({ entity: 'split', id, scope, data }));
}

export const walletCommands: CommandRegistry = {
  /** Sandbox only: adds money from the system float so the demo can move funds. */
  async 'wallet.topUp'(conn, raw, ctx) {
    const m = await me(conn, ctx);
    const d = topUpSchema.parse(raw);
    const float = await ensureAccount(conn, 'SYSTEM', 'SYSTEM', d.currency, 'FLOAT');
    const main = await ensureAccount(conn, 'MEMBER', m.code, d.currency);
    await post(conn, { id: d.id, kind: 'TOP_UP', currency: d.currency, amount: d.amount, from: 'SYSTEM', to: m.code, meta: { sandbox: true } }, [
      { account: float, currency: d.currency, amount: -d.amount }, { account: main, currency: d.currency, amount: d.amount },
    ], ctx.actorId);
    return [...(await txnChanges(conn, d.id)), ...(await accountChanges(conn, [main]))];
  },

  async 'payment.send'(conn, raw, ctx) {
    const m = await me(conn, ctx);
    const d = sendSchema.parse(raw);
    invariant(d.to !== m.code, 'You cannot send to yourself');
    await memberExists(conn, d.to);
    await checkEnvelope(conn, m.code, d.category, d.currency, d.amount);
    const from = await ensureAccount(conn, 'MEMBER', m.code, d.currency);
    const to = await ensureAccount(conn, 'MEMBER', d.to, d.currency);
    const ru = await roundUpLines(conn, m.code, d.currency, d.amount, m.roundUpStep);
    await post(conn, { id: d.id, kind: 'SEND', currency: d.currency, amount: d.amount, from: m.code, to: d.to, category: d.category, meta: { roundUp: ru.spare } }, [
      { account: from, currency: d.currency, amount: -d.amount }, { account: to, currency: d.currency, amount: d.amount }, ...ru.lines,
    ], ctx.actorId);
    const env = await envelopeChange(conn, m.code, d.category, d.currency);
    return [...(await txnChanges(conn, d.id)), ...(await accountChanges(conn, [from, to, accountId(m.code, d.currency, 'SAVINGS')])), ...(env ? [env] : [])];
  },

  /** Pay a merchant by code. The payer pays the price; the merchant's fee goes to the platform fee account. */
  async 'payment.merchant'(conn, raw, ctx) {
    const m = await me(conn, ctx);
    const d = merchantPaySchema.parse(raw);
    const [mer] = await conn.query('SELECT * FROM merchants WHERE code = ?', [d.merchantCode]);
    if (!mer) throw new NotFoundError(`Merchant ${d.merchantCode}`);
    await checkEnvelope(conn, m.code, d.category, d.currency, d.amount);
    const fee = merchantFee(d.amount, { bps: Number(mer.fee_bps), min: Number(mer.fee_min), max: Number(mer.fee_max) });
    const from = await ensureAccount(conn, 'MEMBER', m.code, d.currency);
    const merchant = await ensureAccount(conn, 'MERCHANT', d.merchantCode, d.currency);
    const fees = await ensureAccount(conn, 'SYSTEM', 'SYSTEM', d.currency, 'FEES');
    const ru = await roundUpLines(conn, m.code, d.currency, d.amount, m.roundUpStep);
    const lines: PostingLine[] = [{ account: from, currency: d.currency, amount: -d.amount }, { account: merchant, currency: d.currency, amount: d.amount - fee }, ...ru.lines];
    if (fee) lines.push({ account: fees, currency: d.currency, amount: fee });
    await post(conn, { id: d.id, kind: 'MERCHANT', currency: d.currency, amount: d.amount, from: m.code, to: d.merchantCode, category: d.category, meta: { fee, roundUp: ru.spare } }, lines, ctx.actorId);
    const env = await envelopeChange(conn, m.code, d.category, d.currency);
    return [...(await txnChanges(conn, d.id)), ...(await accountChanges(conn, [from, accountId(m.code, d.currency, 'SAVINGS')])), ...(env ? [env] : [])];
  },

  async 'savings.move'(conn, raw, ctx) {
    const m = await me(conn, ctx);
    const d = savingsMoveSchema.parse(raw);
    const main = await ensureAccount(conn, 'MEMBER', m.code, d.currency);
    const savings = await ensureAccount(conn, 'MEMBER', m.code, d.currency, 'SAVINGS');
    const sign = d.direction === 'TO_SAVINGS' ? 1 : -1;
    await post(conn, { id: d.id, kind: d.direction, currency: d.currency, amount: d.amount, from: m.code, to: m.code }, [
      { account: main, currency: d.currency, amount: -sign * d.amount }, { account: savings, currency: d.currency, amount: sign * d.amount },
    ], ctx.actorId);
    return [...(await txnChanges(conn, d.id)), ...(await accountChanges(conn, [main, savings]))];
  },

  async 'member.setRoundUp'(conn, raw, ctx) {
    const m = await me(conn, ctx);
    const d = roundUpSchema.parse(raw);
    await conn.query('UPDATE members SET round_up_step = ? WHERE code = ?', [d.step, m.code]);
    return [{ entity: 'profile', id: m.code, scope: m.code, data: { id: m.code, code: m.code, roundUpStep: d.step } }];
  },

  async 'envelope.set'(conn, raw, ctx) {
    const m = await me(conn, ctx);
    const d = envelopeSchema.parse(raw);
    if (d.monthlyCap === 0) {
      await conn.query('DELETE FROM envelopes WHERE member_code = ? AND category = ? AND currency = ?', [m.code, d.category, d.currency]);
      const id = `${m.code}:${d.category}:${d.currency}`;
      return [{ entity: 'envelope', id, op: 'delete', scope: m.code, data: { id } }];
    }
    await conn.query('INSERT INTO envelopes (member_code, category, currency, monthly_cap, hard) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE monthly_cap = VALUES(monthly_cap), hard = VALUES(hard)', [m.code, d.category, d.currency, d.monthlyCap, d.hard]);
    return [(await envelopeChange(conn, m.code, d.category, d.currency))!];
  },

  async 'kitty.create'(conn, raw, ctx) {
    const m = await me(conn, ctx);
    const d = kittyCreateSchema.parse(raw);
    const members = [...new Set([m.code, ...d.members])];
    for (const code of members) await memberExists(conn, code);
    await conn.query('INSERT INTO kitties (code, label, currency, rule, created_by) VALUES (?, ?, ?, ?, ?)', [d.code, d.label, d.currency, d.rule, m.code]);
    for (const code of members) await conn.query('INSERT INTO kitty_members (kitty_code, member_code) VALUES (?, ?)', [d.code, code]);
    const acc = await ensureAccount(conn, 'KITTY', d.code, d.currency);
    const kitty = await fanOut(conn, [d.code], { entity: 'kitty', id: d.code, data: { id: d.code, code: d.code, label: d.label, currency: d.currency, rule: d.rule, members, createdBy: m.code } });
    return [...kitty, ...(await accountChanges(conn, [acc]))];
  },

  async 'kitty.contribute'(conn, raw, ctx) {
    const m = await me(conn, ctx);
    const d = contributeSchema.parse(raw);
    const { k } = await kittyOf(conn, d.kittyCode, m.code);
    const from = await ensureAccount(conn, 'MEMBER', m.code, k.currency);
    const to = accountId(k.code, k.currency);
    await post(conn, { id: d.id, kind: 'KITTY_IN', currency: k.currency, amount: d.amount, from: m.code, to: k.code }, [
      { account: from, currency: k.currency, amount: -d.amount }, { account: to, currency: k.currency, amount: d.amount },
    ], ctx.actorId);
    return [...(await txnChanges(conn, d.id)), ...(await accountChanges(conn, [from, to]))];
  },

  /** Any member may ask to take money out; it only moves once enough members approve. */
  async 'kitty.requestWithdrawal'(conn, raw, ctx) {
    const m = await me(conn, ctx);
    const d = withdrawRequestSchema.parse(raw);
    const { k, members } = await kittyOf(conn, d.kittyCode, m.code);
    invariant(members.includes(d.toMember), `${d.toMember} is not in this kitty`);
    const [bal] = await conn.query('SELECT balance FROM ledger_accounts WHERE id = ?', [accountId(k.code, k.currency)]);
    invariant(Number(bal?.balance ?? 0) >= d.amount, 'The kitty does not hold that much');
    const votes = { [m.code]: true };
    await conn.query('INSERT INTO kitty_withdrawals (id, kitty_code, amount, to_member, purpose, requested_by, votes) VALUES (?, ?, ?, ?, ?, ?, ?)', [d.id, k.code, d.amount, d.toMember, d.purpose, m.code, JSON.stringify(votes)]);
    return executeIfDecided(conn, d.id, members.length, k.rule, ctx);
  },

  async 'kitty.vote'(conn, raw, ctx) {
    const m = await me(conn, ctx);
    const d = voteSchema.parse(raw);
    const [w] = await conn.query('SELECT * FROM kitty_withdrawals WHERE id = ? FOR UPDATE', [d.withdrawalId]);
    if (!w) throw new NotFoundError('Withdrawal');
    const { k, members } = await kittyOf(conn, w.kitty_code, m.code);
    invariant(w.status === 'PENDING', `Withdrawal is already ${w.status.toLowerCase()}`);
    const votes = parseJson<Record<string, boolean>>(w.votes);
    invariant(!(m.code in votes), 'You already voted');
    votes[m.code] = d.approve;
    await conn.query('UPDATE kitty_withdrawals SET votes = ? WHERE id = ?', [JSON.stringify(votes), w.id]);
    return executeIfDecided(conn, w.id, members.length, k.rule, ctx);
  },

  /** Pay a shared bill: the creator already paid, everyone else owes their part to the creator. */
  async 'split.create'(conn, raw, ctx) {
    const m = await me(conn, ctx);
    const d = splitCreateSchema.parse(raw);
    invariant(m.code in d.weights, 'Include yourself in the split');
    for (const code of Object.keys(d.weights)) await memberExists(conn, code);
    const parts = splitBill(d.total, d.weights);
    await conn.query('INSERT INTO splits (id, creditor, currency, total, category) VALUES (?, ?, ?, ?, ?)', [d.id, m.code, d.currency, d.total, d.category]);
    for (const [code, amount] of Object.entries(parts)) {
      // The creditor's own share is settled from the start.
      await conn.query('INSERT INTO split_parts (split_id, member_code, amount, settled_txn) VALUES (?, ?, ?, ?)', [d.id, code, amount, code === m.code ? d.id : null]);
    }
    return splitChanges(conn, d.id);
  },

  async 'split.settle'(conn, raw, ctx) {
    const m = await me(conn, ctx);
    const d = settleSchema.parse(raw);
    const [s] = await conn.query('SELECT * FROM splits WHERE id = ?', [d.splitId]);
    if (!s) throw new NotFoundError('Split');
    const [p] = await conn.query('SELECT * FROM split_parts WHERE split_id = ? AND member_code = ? FOR UPDATE', [d.splitId, m.code]);
    invariant(p, 'You are not part of this split');
    invariant(!p.settled_txn, 'Already settled');
    const amount = Number(p.amount);
    await checkEnvelope(conn, m.code, s.category, s.currency, amount);
    const from = await ensureAccount(conn, 'MEMBER', m.code, s.currency);
    const to = await ensureAccount(conn, 'MEMBER', s.creditor, s.currency);
    await post(conn, { id: d.id, kind: 'SPLIT_SETTLE', currency: s.currency, amount, from: m.code, to: s.creditor, category: s.category, refId: d.splitId }, [
      { account: from, currency: s.currency, amount: -amount }, { account: to, currency: s.currency, amount },
    ], ctx.actorId);
    await conn.query('UPDATE split_parts SET settled_txn = ? WHERE split_id = ? AND member_code = ?', [d.id, d.splitId, m.code]);
    const env = await envelopeChange(conn, m.code, s.category, s.currency);
    return [...(await splitChanges(conn, d.splitId)), ...(await txnChanges(conn, d.id)), ...(await accountChanges(conn, [from, to])), ...(env ? [env] : [])];
  },
};

async function executeIfDecided(conn: Conn, id: string, memberCount: number, rule: ApprovalRule, ctx: RequestContext): Promise<Change[]> {
  const [w] = await conn.query('SELECT * FROM kitty_withdrawals WHERE id = ?', [id]);
  const state = withdrawalState(parseJson(w.votes), memberCount, rule);
  const extra: Change[] = [];
  if (state === 'APPROVED') {
    const [k] = await conn.query('SELECT * FROM kitties WHERE code = ?', [w.kitty_code]);
    const from = accountId(k.code, k.currency);
    const to = await ensureAccount(conn, 'MEMBER', w.to_member, k.currency);
    const [bal] = await conn.query('SELECT balance FROM ledger_accounts WHERE id = ? FOR UPDATE', [from]);
    if (Number(bal.balance) < Number(w.amount)) {
      // Money left the kitty since the request: record the failure instead of overdrawing.
      await conn.query("UPDATE kitty_withdrawals SET status = 'FAILED' WHERE id = ?", [id]);
    } else {
      const txnId = crypto.randomUUID();
      await post(conn, { id: txnId, kind: 'KITTY_OUT', currency: k.currency, amount: Number(w.amount), from: k.code, to: w.to_member, category: w.purpose, refId: id }, [
        { account: from, currency: k.currency, amount: -Number(w.amount) }, { account: to, currency: k.currency, amount: Number(w.amount) },
      ], ctx.actorId);
      await conn.query("UPDATE kitty_withdrawals SET status = 'APPROVED', txn_id = ? WHERE id = ?", [txnId, id]);
      extra.push(...(await txnChanges(conn, txnId)), ...(await accountChanges(conn, [from, to])));
    }
  } else if (state === 'REJECTED') {
    await conn.query("UPDATE kitty_withdrawals SET status = 'REJECTED' WHERE id = ?", [id]);
  }
  return [...(await withdrawalChanges(conn, id)), ...extra];
}
