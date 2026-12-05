import { useState } from 'react';
import { Card, Empty } from '../components/ui';
import { useWallet } from '../hooks/useWallet';
import { apiGet } from '../sync/api';

interface Line { id: string; kind: string; from_code: string; to_code: string; category: string | null; created_at: string; amount: number; balance_after: number }
interface Statement { opening: number; closing: number; lines: Line[] }

export function Statement() {
  const { currency, fmt } = useWallet();
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [st, setSt] = useState<Statement | null>(null);
  const [error, setError] = useState('');

  const load = () => {
    setError('');
    apiGet<Statement>(`/reports/statement?currency=${currency}&month=${month}`).then(setSt).catch((e: Error) => setError(navigator.onLine ? e.message : 'Statements need a connection.'));
  };

  return (
    <Card title="Statement" actions={<div className="row"><input type="month" value={month} onChange={(e) => setMonth(e.target.value)} /><button onClick={load}>Load</button></div>}>
      {error && <p className="error">{error}</p>}
      {!st && !error && <Empty>Choose a month and load it (online).</Empty>}
      {st && (
        <table>
          <thead><tr><th>Date</th><th>What</th><th className="num">Amount</th><th className="num">Balance</th></tr></thead>
          <tbody>
            <tr><td colSpan={3}>Opening balance</td><td className="num">{fmt(st.opening)}</td></tr>
            {st.lines.map((l, i) => <tr key={l.id + i}><td>{l.created_at.slice(0, 10)}</td><td>{l.kind.toLowerCase().replace('_', ' ')} {l.category ? `· ${l.category.toLowerCase()}` : ''}</td><td className="num">{fmt(l.amount)}</td><td className="num">{fmt(l.balance_after)}</td></tr>)}
          </tbody>
          <tfoot><tr><td colSpan={3}>Closing balance</td><td className="num">{fmt(st.closing)}</td></tr></tfoot>
        </table>
      )}
    </Card>
  );
}
