import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type FormEvent } from 'react';
import { CATEGORIES, splitBill, toMinor, type Category } from '@kittyline/shared';
import { Card, Empty, Field, PendingTag } from '../components/ui';
import { db } from '../db/local';
import { queue, useWallet } from '../hooks/useWallet';

export function Splits() {
  const { code, currency, fmt, available } = useWallet();
  const splits = useLiveQuery(() => db.splits.orderBy('createdAt').reverse().toArray(), [], []);
  const directory = useLiveQuery(() => db.directory.get('MEMBERS'), []);
  const [total, setTotal] = useState('');
  const [category, setCategory] = useState<Category>('FOOD');
  const [weights, setWeights] = useState<Record<string, number>>({});

  const all = { [code]: weights[code] ?? 1, ...Object.fromEntries(Object.entries(weights).filter(([k, w]) => k !== code && w > 0)) };
  let minor = 0;
  try { minor = total ? toMinor(total, currency) : 0; } catch { minor = 0; }
  const preview = minor > 0 && Object.keys(all).length >= 2 ? splitBill(minor, all) : null;

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!preview) return;
    const id = crypto.randomUUID();
    await queue('split', 'create', { id, currency, total: minor, category, weights: all }, {
      table: 'splits', row: { id, creditor: code, currency, total: minor, category, createdAt: new Date().toISOString(), parts: Object.entries(preview).map(([member, amount]) => ({ member, amount, settled: member === code })) },
    });
    setTotal(''); setWeights({});
  };
  const settle = async (splitId: string) => {
    const s = splits.find((x) => x.id === splitId)!;
    await queue('split', 'settle', { id: crypto.randomUUID(), splitId }, { table: 'splits', row: { ...s, parts: s.parts.map((p) => (p.member === code ? { ...p, settled: true } : p)) } });
  };

  const owe = splits.filter((s) => s.creditor !== code && s.parts.some((p) => p.member === code && !p.settled));
  const mine = splits.filter((s) => s.creditor === code);
  return (
    <>
      <Card title="You owe">
        {owe.length === 0 && <Empty>Nothing to pay back.</Empty>}
        <ul className="list">
          {owe.map((s) => {
            const part = s.parts.find((p) => p.member === code)!;
            return (
              <li key={s.id}>
                <span>{s.creditor} · {s.category.toLowerCase()} <PendingTag pending={s._pending} /></span>
                <button className="primary" disabled={part.amount > available && s.currency === currency} onClick={() => void settle(s.id)}>Pay {fmt(part.amount, s.currency)}</button>
              </li>
            );
          })}
        </ul>
      </Card>
      <Card title="Split a bill you paid">
        <form className="form" onSubmit={create}>
          <div className="amount"><input inputMode="decimal" placeholder="Bill total" value={total} onChange={(e) => setTotal(e.target.value)} /><span>{currency}</span></div>
          <div className="chips">{CATEGORIES.map((c) => <button type="button" key={c} className={c === category ? 'on' : ''} onClick={() => setCategory(c)}>{c.toLowerCase()}</button>)}</div>
          <Field label="Shares per person" hint="1 = an equal share. Give 2 to someone who had double.">
            <div className="weights">
              {[code, ...(directory?.codes ?? []).filter((c) => c !== code)].map((c) => (
                <label key={c}>
                  <span>{c}{c === code ? ' (you)' : ''}</span>
                  <input type="number" min={0} max={10} value={c === code ? (weights[c] ?? 1) : (weights[c] ?? 0)} onChange={(e) => setWeights({ ...weights, [c]: Number(e.target.value) })} />
                  <b>{preview?.[c] !== undefined ? fmt(preview[c]!) : ''}</b>
                </label>
              ))}
            </div>
          </Field>
          <button className="primary" disabled={!preview}>Send split</button>
        </form>
      </Card>
      <Card title="Your splits">
        {mine.length === 0 && <Empty>None yet.</Empty>}
        <ul className="list">
          {mine.map((s) => {
            const paid = s.parts.filter((p) => p.settled).reduce((a, p) => a + p.amount, 0);
            return (
              <li key={s.id}>
                <div style={{ flex: 1 }}>
                  <strong>{fmt(s.total, s.currency)}</strong> <span className="muted">· {s.category.toLowerCase()}</span> <PendingTag pending={s._pending} />
                  <div className="bar"><i style={{ width: `${(paid / s.total) * 100}%` }} /></div>
                  <p className="muted">{s.parts.filter((p) => !p.settled).map((p) => `${p.member} ${fmt(p.amount, s.currency)}`).join(' · ') || 'all settled'}</p>
                </div>
              </li>
            );
          })}
        </ul>
      </Card>
    </>
  );
}
