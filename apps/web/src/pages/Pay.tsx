import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type FormEvent } from 'react';
import { CATEGORIES, envelopeVerdict, roundUp, toMinor, type Category } from '@kittyline/shared';
import { Card, Field } from '../components/ui';
import { db } from '../db/local';
import { queue, useWallet } from '../hooks/useWallet';

export function Pay() {
  const { code, currency, available, fmt, profile } = useWallet();
  const [mode, setMode] = useState<'FRIEND' | 'MERCHANT'>('FRIEND');
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<Category>('FOOD');
  const [done, setDone] = useState('');
  const directory = useLiveQuery(() => db.directory.get('MEMBERS'), []);
  const merchants = useLiveQuery(() => db.merchants.toArray(), [], []);
  const envelope = useLiveQuery(() => db.envelopes.get(`${code}:${category}:${currency}`), [code, category, currency]);

  let minor = 0;
  try { minor = amount ? toMinor(amount, currency) : 0; } catch { minor = 0; }
  const spare = roundUp(minor, profile?.roundUpStep ?? 0);
  const verdict = envelope ? envelopeVerdict(envelope.spent, envelope.monthlyCap, minor, envelope.hard) : 'OK';
  const valid = minor > 0 && to && minor <= available && verdict !== 'BLOCK';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    const id = crypto.randomUUID();
    const row = { id, kind: mode === 'FRIEND' ? 'SEND' : 'MERCHANT', currency, amount: minor, from: code, to, category, refId: null, createdAt: new Date().toISOString() };
    if (mode === 'FRIEND') await queue('payment', 'send', { id, to, currency, amount: minor, category }, { table: 'txns', row });
    else await queue('payment', 'merchant', { id, merchantCode: to, currency, amount: minor, category }, { table: 'txns', row });
    setDone(`${fmt(minor)} to ${to} queued. It is sent as soon as you are online, and never twice.`);
    setAmount('');
  };

  const options = mode === 'FRIEND' ? (directory?.codes ?? []).filter((c) => c !== code) : merchants.map((m) => m.code);
  return (
    <Card title="Pay">
      <div className="tabs">
        <button className={mode === 'FRIEND' ? 'on' : ''} onClick={() => { setMode('FRIEND'); setTo(''); }}>A friend</button>
        <button className={mode === 'MERCHANT' ? 'on' : ''} onClick={() => { setMode('MERCHANT'); setTo(''); }}>A shop</button>
      </div>
      <form className="form" onSubmit={submit}>
        <Field label={mode === 'FRIEND' ? 'Wallet code' : 'Merchant code'} hint={mode === 'FRIEND' ? 'Codes like W_0002. Kittyline never asks for phone numbers.' : 'Shown on the shop counter, e.g. M_001.'}>
          <input list="to-list" value={to} onChange={(e) => setTo(e.target.value.toUpperCase())} required />
          <datalist id="to-list">{options.map((o) => <option key={o} value={o} />)}</datalist>
        </Field>
        <div className="amount">
          <input inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Amount" />
          <span>{currency}</span>
        </div>
        <div className="chips">{CATEGORIES.map((c) => <button type="button" key={c} className={c === category ? 'on' : ''} onClick={() => setCategory(c)}>{c.toLowerCase()}</button>)}</div>
        {envelope && (
          <div className={`env env-${verdict}`}>
            <div className="bar"><i style={{ width: `${Math.min(100, ((envelope.spent + minor) / envelope.monthlyCap) * 100)}%` }} /></div>
            <span>{category.toLowerCase()} envelope: {fmt(envelope.spent + minor)} of {fmt(envelope.monthlyCap)} {verdict === 'BLOCK' ? '· over the hard cap' : verdict === 'WARN' ? '· nearly used up' : ''}</span>
          </div>
        )}
        {spare > 0 && <p className="muted">+ {fmt(spare)} round-up to your savings vault</p>}
        {minor > available && <p className="error">More than your available {fmt(available)}.</p>}
        <button className="primary" disabled={!valid}>Pay {minor ? fmt(minor) : ''}</button>
        {done && <p className="ok">{done}</p>}
      </form>
    </Card>
  );
}
