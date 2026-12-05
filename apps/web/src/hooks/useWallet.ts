import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { formatMinor, type CurrencyCode } from '@kittyline/shared';
import { db, OUTGOING } from '../db/local';
import { syncManager } from '../sync/manager';
import { useScope } from './useScope';

const CURRENCY_SLOT = 'kittyline_currency';

/** The device's wallet, the chosen display currency and its available balance. */
export function useWallet() {
  const { code } = useScope();
  const [currency, setCur] = useState<CurrencyCode>(() => (localStorage.getItem(CURRENCY_SLOT) as CurrencyCode) || 'USD');
  const setCurrency = (c: CurrencyCode) => { localStorage.setItem(CURRENCY_SLOT, c); setCur(c); };
  const profile = useLiveQuery(() => db.profile.get(code), [code]);
  const data = useLiveQuery(async () => {
    const main = await db.accounts.get(`${code}:${currency}:MAIN`);
    const savings = await db.accounts.get(`${code}:${currency}:SAVINGS`);
    // Payments still in the outbox are not in the server balance yet: hold them back.
    const held = (await db.txns.where('from').equals(code).toArray()).filter((t) => t._pending && t.currency === currency && OUTGOING.has(t.kind)).reduce((s, t) => s + t.amount, 0);
    return { main: main?.balance ?? 0, savings: savings?.balance ?? 0, held };
  }, [code, currency]);
  const fmt = (n: number, c: CurrencyCode = currency) => formatMinor(n, c);
  return { code, currency, setCurrency, profile, main: data?.main ?? 0, savings: data?.savings ?? 0, available: (data?.main ?? 0) - (data?.held ?? 0), fmt };
}

export async function queue(entity: string, op: string, data: unknown, optimistic?: { table: string; row: { id: string } & Record<string, unknown> }) {
  if (!optimistic) return syncManager.enqueue(entity, op, data);
  await db.transaction('rw', db.table(optimistic.table), db.outbox, async () => {
    await db.table(optimistic.table).put({ ...optimistic.row, _pending: 1 });
    await syncManager.enqueue(entity, op, data, { table: optimistic.table, id: optimistic.row.id });
  });
}
