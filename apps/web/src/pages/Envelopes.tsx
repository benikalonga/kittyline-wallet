import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type FormEvent } from 'react';
import { CATEGORIES, envelopeVerdict, toMinor, type Category } from '@kittyline/shared';
import { Card, Empty, Field, PendingTag } from '../components/ui';
import { db } from '../db/local';
import { queue, useWallet } from '../hooks/useWallet';

export function Envelopes() {
  const { code, currency, fmt } = useWallet();
  const envelopes = useLiveQuery(() => db.envelopes.filter((e) => e.currency === currency).toArray(), [currency], []);
  const [category, setCategory] = useState<Category>('FOOD');
  const [cap, setCap] = useState('');
  const [hard, setHard] = useState(false);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const monthlyCap = toMinor(cap || '0', currency);
    const id = `${code}:${category}:${currency}`;
    const existing = await db.envelopes.get(id);
    await queue('envelope', 'set', { category, currency, monthlyCap, hard }, { table: 'envelopes', row: { id, category, currency, monthlyCap, hard, spent: existing?.spent ?? 0, month: new Date().toISOString().slice(0, 7) } });
    setCap('');
  };

  return (
    <Card title={`Envelopes · ${currency}`}>
      {envelopes.length === 0 && <Empty>No envelope. Set a monthly cap per category to keep spending in check.</Empty>}
      <ul className="list">
        {envelopes.map((e) => {
          const v = envelopeVerdict(e.spent, e.monthlyCap, 0, e.hard);
          return (
            <li key={e.id}>
              <div style={{ flex: 1 }}>
                <strong>{e.category.toLowerCase()}</strong> {e.hard && <span className="tag">hard cap</span>} <PendingTag pending={e._pending} />
                <div className={`bar bar-${v}`}><i style={{ width: `${Math.min(100, (e.spent / e.monthlyCap) * 100)}%` }} /></div>
                <p className="muted">{fmt(e.spent)} of {fmt(e.monthlyCap)} this month</p>
              </div>
            </li>
          );
        })}
      </ul>
      <form className="form" onSubmit={save}>
        <div className="row">
          <select value={category} onChange={(e) => setCategory(e.target.value as Category)} style={{ flex: 1 }}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
          <input inputMode="decimal" placeholder="Monthly cap (0 removes)" value={cap} onChange={(e) => setCap(e.target.value)} style={{ flex: 1 }} />
        </div>
        <Field label=""><label className="check"><input type="checkbox" checked={hard} onChange={(e) => setHard(e.target.checked)} /> Hard cap: refuse payments over it</label></Field>
        <button>Save envelope</button>
      </form>
    </Card>
  );
}
