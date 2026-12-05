import { Router } from 'express';
import { z } from 'zod';
import { currencySchema } from '@kittyline/shared';
import { pool } from '../db/pool';
import { DomainError } from '../errors';
import { ah, ctxOf, requireRole } from '../http/context';

export const domainRouter = Router();

/** Monthly statement for the device's wallet: opening, every entry with its running balance, closing. */
domainRouter.get(
  '/reports/statement',
  ah(async (req, res) => {
    const { currency, month } = z.object({ currency: currencySchema, month: z.string().regex(/^\d{4}-\d{2}$/) }).parse(req.query);
    const wallet = ctxOf(res).scopes[0];
    if (!wallet?.startsWith('W_')) throw new DomainError('Device is not scoped to a wallet', 'FORBIDDEN');
    const account = `${wallet}:${currency}:MAIN`;
    const from = `${month}-01`;
    const [open] = await pool.query(
      'SELECT e.balance_after FROM ledger_entries e JOIN ledger_txns t ON t.id = e.txn_id WHERE e.account_id = ? AND t.created_at < ? ORDER BY e.id DESC LIMIT 1',
      [account, from],
    );
    const rows = await pool.query(
      `SELECT t.id, t.kind, t.from_code, t.to_code, t.category, t.created_at, e.amount, e.balance_after
       FROM ledger_entries e JOIN ledger_txns t ON t.id = e.txn_id
       WHERE e.account_id = ? AND t.created_at >= ? AND t.created_at < DATE_ADD(?, INTERVAL 1 MONTH) ORDER BY e.id`,
      [account, from, from],
    );
    const lines = rows.map((r: Record<string, unknown>) => ({ ...r, amount: Number(r.amount), balance_after: Number(r.balance_after) }));
    const opening = Number(open?.balance_after ?? 0);
    res.json({ account, month, opening, closing: lines.at(-1)?.balance_after ?? opening, lines });
  }),
);

/** Trial balance: every currency must sum to zero across all accounts. Operators only. */
domainRouter.get(
  '/reports/ledger-check',
  requireRole('OPERATOR'),
  ah(async (_req, res) => {
    const rows = await pool.query('SELECT currency, CAST(SUM(balance) AS SIGNED) AS total, COUNT(*) AS accounts FROM ledger_accounts GROUP BY currency');
    const entries = await pool.query('SELECT t.currency, CAST(SUM(e.amount) AS SIGNED) AS total FROM ledger_entries e JOIN ledger_txns t ON t.id = e.txn_id GROUP BY t.currency');
    res.json({
      balanced: rows.every((r: { total: number }) => Number(r.total) === 0) && entries.every((r: { total: number }) => Number(r.total) === 0),
      accounts: rows.map((r: Record<string, unknown>) => ({ currency: r.currency, total: Number(r.total), accounts: Number(r.accounts) })),
    });
  }),
);
