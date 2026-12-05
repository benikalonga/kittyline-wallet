import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { CURRENCY_CODES, toMinor, type CurrencyCode } from '@kittyline/shared';
import { Card, Empty, PendingTag } from '../components/ui';
import { db, OUTGOING } from '../db/local';
import { queue, useWallet } from '../hooks/useWallet';

const LABEL: Record<string, string> = { TOP_UP: 'Top-up', SEND: 'Sent', MERCHANT: 'Paid', KITTY_IN: 'To kitty', KITTY_OUT: 'From kitty', SPLIT_SETTLE: 'Split', TO_SAVINGS: 'To savings', TO_MAIN: 'From savings' };

export function Home() {
  const { code, currency, setCurrency, main, savings, available, fmt, profile } = useWallet();
  const txns = useLiveQuery(() => db.txns.orderBy('createdAt').reverse().limit(30).toArray(), [], []);
  const [move, setMove] = useState('');
  const [top, setTop] = useState('');

  const savingsMove = async (direction: 'TO_SAVINGS' | 'TO_MAIN') => {
    const amount = toMinor(move, currency);
    const id = crypto.randomUUID();
    await queue('savings', 'move', { id, currency, amount, direction }, { table: 'txns', row: { id, kind: direction, currency, amount, from: code, to: code, category: null, refId: null, createdAt: new Date().toISOString() } });
    setMove('');
  };
  const topUp = async () => {
    await queue('wallet', 'topUp', { id: crypto.randomUUID(), currency, amount: toMinor(top, currency) });
    setTop('');
  };
  const roundUp = async (step: number) => {
    await queue('member', 'setRoundUp', { step }, { table: 'profile', row: { id: code, code, roundUpStep: step } });
  };

  return (
    <>
      <section className="balance">
        <div className="cur">
          {CURRENCY_CODES.filter((c) => c === 'USD' || c === 'CDF').map((c) => (
            <button key={c} className={c === currency ? 'on' : ''} onClick={() => setCurrency(c as CurrencyCode)}>{c}</button>
          ))}
        </div>
        <span>Available</span>
        <strong>{fmt(available)}</strong>
        {available !== main && <small>{fmt(main - available)} waiting to sync</small>}
        <div className="vault">
          <span>Savings vault</span>
          <b>{fmt(savings)}</b>
        </div>
      </section>

      <Card title="Savings">
        <div className="row">
          <input inputMode="decimal" placeholder="Amount" value={move} onChange={(e) => setMove(e.target.value)} />
          <button disabled={!move} onClick={() => void savingsMove('TO_SAVINGS')}>Save</button>
          <button disabled={!move} onClick={() => void savingsMove('TO_MAIN')}>Take out</button>
        </div>
        <p className="muted">Round-up: every payment rounds up to the next step and the change goes to the vault.</p>
        <div className="chips">
          {[0, 100, 500, 1_000].map((s) => (
            <button key={s} className={(profile?.roundUpStep ?? 0) === s ? 'on' : ''} onClick={() => void roundUp(s)}>{s ? fmt(s) : 'Off'}</button>
          ))}
        </div>
      </Card>

      <Card title="Activity">
        {txns.length === 0 && <Empty>No activity yet.</Empty>}
        <ul className="feed">
          {txns.map((t) => {
            const mine = t.from === code || t.to === code;
            const out = t.from === code && OUTGOING.has(t.kind);
            // Kitty activity between other members is shown without a sign: it is not my money moving.
            const sign = !mine || t.kind === 'TO_SAVINGS' || t.kind === 'TO_MAIN' ? '' : out ? '−' : '+';
            const other = !mine ? `${t.from} → ${t.to}` : out ? t.to : t.from;
            return (
              <li key={t.id}>
                <span className="dot">{(LABEL[t.kind] ?? t.kind).slice(0, 1)}</span>
                <div>
                  <strong>{LABEL[t.kind] ?? t.kind}</strong> <span className="muted">{other !== code ? other : ''} {t.category ? `· ${t.category.toLowerCase()}` : ''}</span>
                  <p className="muted">{t.createdAt.slice(0, 16).replace('T', ' ')} <PendingTag pending={t._pending} /></p>
                </div>
                <b className={sign === '+' ? 'in' : ''}>{sign}{fmt(t.amount, t.currency)}</b>
              </li>
            );
          })}
        </ul>
      </Card>

      <Card title="Sandbox top-up">
        <p className="muted">Demo money from the system float. Real deployments connect a licensed payment partner instead.</p>
        <div className="row"><input inputMode="decimal" placeholder="Amount" value={top} onChange={(e) => setTop(e.target.value)} /><button disabled={!top} onClick={() => void topUp()}>Add {currency}</button></div>
      </Card>
    </>
  );
}
