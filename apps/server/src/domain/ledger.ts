import { accountId, postingErrors, type PostingLine } from '@kittyline/shared';
import type { CurrencyCode } from '@kittyline/shared';
import type { Conn } from '../db/pool';
import { DomainError } from '../errors';
import type { Change } from '../sync/engine';

type OwnerType = 'MEMBER' | 'KITTY' | 'MERCHANT' | 'SYSTEM';
type Kind = 'MAIN' | 'SAVINGS' | 'FEES' | 'FLOAT';

export async function ensureAccount(conn: Conn, ownerType: OwnerType, owner: string, currency: CurrencyCode, kind: Kind = 'MAIN'): Promise<string> {
  const id = accountId(owner, currency, kind);
  await conn.query('INSERT IGNORE INTO ledger_accounts (id, owner_type, owner_code, kind, currency) VALUES (?, ?, ?, ?, ?)', [id, ownerType, owner, kind, currency]);
  return id;
}

export interface Txn {
  id: string;
  kind: string;
  currency: CurrencyCode;
  amount: number;
  from: string;
  to: string;
  category?: string | null;
  refId?: string | null;
  meta?: unknown;
}

/**
 * Write one balanced posting. Accounts are locked in id order (no deadlocks) and a
 * customer account that would go below zero rejects the whole posting.
 */
export async function post(conn: Conn, txn: Txn, lines: PostingLine[], actor: string): Promise<void> {
  const errors = postingErrors(lines);
  if (errors.length) throw new Error(`Unbalanced posting ${txn.id}: ${errors.join('; ')}`);
  const ids = [...new Set(lines.map((l) => l.account))].sort();
  const rows: Array<{ id: string; owner_type: string; balance: number }> = await conn.query('SELECT id, owner_type, balance FROM ledger_accounts WHERE id IN (?) ORDER BY id FOR UPDATE', [ids]);
  const balance = new Map(rows.map((r) => [r.id, Number(r.balance)]));
  const type = new Map(rows.map((r) => [r.id, r.owner_type]));
  for (const id of ids) if (!balance.has(id)) throw new Error(`Unknown account ${id}`);

  await conn.query('INSERT INTO ledger_txns (id, kind, currency, amount, from_code, to_code, category, ref_id, created_by, meta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
    txn.id, txn.kind, txn.currency, txn.amount, txn.from, txn.to, txn.category ?? null, txn.refId ?? null, actor, txn.meta === undefined ? null : JSON.stringify(txn.meta),
  ]);
  for (const l of lines) {
    const after = balance.get(l.account)! + l.amount;
    if (after < 0 && type.get(l.account) !== 'SYSTEM') throw new DomainError('Insufficient funds', 'INSUFFICIENT_FUNDS');
    balance.set(l.account, after);
    await conn.query('UPDATE ledger_accounts SET balance = ? WHERE id = ?', [after, l.account]);
    await conn.query('INSERT INTO ledger_entries (txn_id, account_id, amount, balance_after) VALUES (?, ?, ?, ?)', [txn.id, l.account, l.amount, after]);
  }
}

/** Members who should see changes to this owner's data (kitties fan out to every member). */
export async function audienceOf(conn: Conn, owner: string): Promise<string[]> {
  if (owner.startsWith('W_')) return [owner];
  if (owner.startsWith('K_')) return (await conn.query('SELECT member_code FROM kitty_members WHERE kitty_code = ?', [owner])).map((r: { member_code: string }) => r.member_code);
  return [];
}

export async function fanOut(conn: Conn, owners: string[], change: Omit<Change, 'scope'>): Promise<Change[]> {
  const scopes = new Set<string>();
  for (const o of owners) for (const s of await audienceOf(conn, o)) scopes.add(s);
  return [...scopes].map((scope) => ({ ...change, scope }));
}

export async function accountChanges(conn: Conn, ids: string[]): Promise<Change[]> {
  const out: Change[] = [];
  const rows = await conn.query('SELECT * FROM ledger_accounts WHERE id IN (?)', [ids]);
  for (const a of rows) {
    out.push(...(await fanOut(conn, [a.owner_code], { entity: 'account', id: a.id, data: { id: a.id, owner: a.owner_code, ownerType: a.owner_type, kind: a.kind, currency: a.currency, balance: Number(a.balance) } })));
  }
  return out;
}

export async function txnChanges(conn: Conn, id: string): Promise<Change[]> {
  const [t] = await conn.query('SELECT * FROM ledger_txns WHERE id = ?', [id]);
  const data = { id, kind: t.kind, currency: t.currency, amount: Number(t.amount), from: t.from_code, to: t.to_code, category: t.category, refId: t.ref_id, createdAt: t.created_at };
  return fanOut(conn, [t.from_code, t.to_code], { entity: 'txn', id, data });
}
