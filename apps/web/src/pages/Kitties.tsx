import { useLiveQuery } from 'dexie-react-hooks';
import { useState, type FormEvent } from 'react';
import { APPROVAL_RULES, CATEGORIES, approvalsNeeded, toMinor, type ApprovalRule, type Category } from '@kittyline/shared';
import { Card, Empty, Field, PendingTag } from '../components/ui';
import { db, type Kitty } from '../db/local';
import { queue, useWallet } from '../hooks/useWallet';

export function Kitties() {
  const { code, currency } = useWallet();
  const kitties = useLiveQuery(() => db.kitties.toArray(), [], []);
  const directory = useLiveQuery(() => db.directory.get('MEMBERS'), []);
  const [label, setLabel] = useState('');
  const [members, setMembers] = useState<string[]>([]);
  const [rule, setRule] = useState<ApprovalRule>('MAJORITY');

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const kcode = 'K_' + crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
    const data = { code: kcode, label: label.toUpperCase().replace(/[^A-Z0-9_ ]/g, ''), currency, members, rule };
    await queue('kitty', 'create', data, { table: 'kitties', row: { id: kcode, ...data, members: [code, ...members], createdBy: code } });
    setLabel(''); setMembers([]);
  };

  return (
    <>
      {kitties.length === 0 && <Card><Empty>No kitty yet. Start one for a trip, a gift or a shared bill.</Empty></Card>}
      {kitties.map((k) => <KittyCard key={k.code} k={k} />)}
      <Card title="New kitty">
        <form className="form" onSubmit={create}>
          <Field label="Label" hint="Upper-case words, e.g. SCHOOL_TRIP"><input value={label} onChange={(e) => setLabel(e.target.value.toUpperCase())} pattern="[A-Z0-9_ ]{1,40}" required /></Field>
          <Field label="Members">
            <div className="chips">
              {(directory?.codes ?? []).filter((c) => c !== code).map((c) => (
                <button type="button" key={c} className={members.includes(c) ? 'on' : ''} onClick={() => setMembers(members.includes(c) ? members.filter((x) => x !== c) : [...members, c])}>{c}</button>
              ))}
            </div>
          </Field>
          <Field label="Who must approve a withdrawal" hint={`With ${members.length + 1} members: ${approvalsNeeded(rule, members.length + 1)} approval(s), the requester included.`}>
            <div className="chips">{APPROVAL_RULES.map((r) => <button type="button" key={r} className={r === rule ? 'on' : ''} onClick={() => setRule(r)}>{r.toLowerCase()}</button>)}</div>
          </Field>
          <button className="primary" disabled={members.length < 1 || !label}>Create {currency} kitty</button>
        </form>
      </Card>
    </>
  );
}

function KittyCard({ k }: { k: Kitty }) {
  const { code, fmt } = useWallet();
  const account = useLiveQuery(() => db.accounts.get(`${k.code}:${k.currency}:MAIN`), [k.code]);
  const withdrawals = useLiveQuery(() => db.withdrawals.where('kittyCode').equals(k.code).reverse().toArray(), [k.code], []);
  const [amount, setAmount] = useState('');
  const [to, setTo] = useState(code);
  const [purpose, setPurpose] = useState<Category>('OTHER');
  const need = approvalsNeeded(k.rule, k.members.length);
  const balance = account?.balance ?? 0;

  const contribute = async () => {
    const id = crypto.randomUUID();
    const amt = toMinor(amount, k.currency);
    await queue('kitty', 'contribute', { id, kittyCode: k.code, amount: amt }, { table: 'txns', row: { id, kind: 'KITTY_IN', currency: k.currency, amount: amt, from: code, to: k.code, category: null, refId: null, createdAt: new Date().toISOString() } });
    setAmount('');
  };
  const request = async () => {
    const id = crypto.randomUUID();
    const amt = toMinor(amount, k.currency);
    await queue('kitty', 'requestWithdrawal', { id, kittyCode: k.code, amount: amt, toMember: to, purpose }, { table: 'withdrawals', row: { id, kittyCode: k.code, amount: amt, toMember: to, purpose, requestedBy: code, votes: { [code]: true }, status: 'PENDING' } });
    setAmount('');
  };
  const vote = async (id: string, approve: boolean) => {
    const w = withdrawals.find((x) => x.id === id)!;
    await queue('kitty', 'vote', { withdrawalId: id, approve }, { table: 'withdrawals', row: { ...w, votes: { ...w.votes, [code]: approve } } });
  };

  return (
    <Card title={k.label} actions={<PendingTag pending={k._pending} />}>
      <div className="kitty">
        <strong>{fmt(balance, k.currency)}</strong>
        <span className="muted">{k.members.length} members · {need} approval(s) to withdraw</span>
        <div className="avatars">{k.members.map((m) => <span key={m} title={m}>{m.slice(-2)}</span>)}</div>
      </div>
      <div className="row">
        <input inputMode="decimal" placeholder={`Amount ${k.currency}`} value={amount} onChange={(e) => setAmount(e.target.value)} />
        <button disabled={!amount} onClick={() => void contribute()}>Add money</button>
      </div>
      <details>
        <summary>Ask to take money out</summary>
        <div className="form" style={{ marginTop: '0.5rem' }}>
          <Field label="Pay to"><select value={to} onChange={(e) => setTo(e.target.value)}>{k.members.map((m) => <option key={m}>{m}</option>)}</select></Field>
          <Field label="Purpose"><select value={purpose} onChange={(e) => setPurpose(e.target.value as Category)}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
          <button disabled={!amount} onClick={() => void request()}>Request {amount || ''}</button>
        </div>
      </details>
      {withdrawals.length > 0 && (
        <ul className="list">
          {withdrawals.map((w) => {
            const yes = Object.values(w.votes).filter(Boolean).length;
            return (
              <li key={w.id}>
                <div>
                  <strong>{fmt(w.amount, k.currency)}</strong> → {w.toMember} <span className="muted">· {w.purpose.toLowerCase()} · {yes}/{need} yes</span> <PendingTag pending={w._pending} />
                  <p className="muted">{w.status.toLowerCase()}</p>
                </div>
                {w.status === 'PENDING' && !(code in w.votes) && (
                  <div className="row"><button onClick={() => void vote(w.id, true)}>Approve</button><button className="danger" onClick={() => void vote(w.id, false)}>Decline</button></div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
