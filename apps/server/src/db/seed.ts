import { emit } from '../sync/engine';
import { pool, withTx } from './pool';

/** Six sandbox wallets and three merchants, all identified by codes only. */
const MEMBERS = ['W_0001', 'W_0002', 'W_0003', 'W_0004', 'W_0005', 'W_0006'];
const MERCHANTS = [
  { code: 'M_001', label: 'MERCHANT_LABEL_001', feeBps: 150, feeMin: 10, feeMax: 500 },
  { code: 'M_002', label: 'MERCHANT_LABEL_002', feeBps: 100, feeMin: 5, feeMax: 300 },
  { code: 'M_003', label: 'MERCHANT_LABEL_003', feeBps: 200, feeMin: 20, feeMax: 1_000 },
];

async function main(): Promise<void> {
  await withTx(async (conn) => {
    for (const code of MEMBERS) {
      await conn.query('INSERT IGNORE INTO members (code) VALUES (?)', [code]);
      await emit(conn, [{ entity: 'profile', id: code, scope: code, data: { id: code, code, roundUpStep: 0 } }]);
      for (const cur of ['USD', 'CDF']) {
        const id = `${code}:${cur}:MAIN`;
        await conn.query("INSERT IGNORE INTO ledger_accounts (id, owner_type, owner_code, kind, currency) VALUES (?, 'MEMBER', ?, 'MAIN', ?)", [id, code, cur]);
        await emit(conn, [{ entity: 'account', id, scope: code, data: { id, owner: code, ownerType: 'MEMBER', kind: 'MAIN', currency: cur, balance: 0 } }]);
      }
    }
    for (const m of MERCHANTS) {
      await conn.query('INSERT IGNORE INTO merchants (code, label, fee_bps, fee_min, fee_max) VALUES (?, ?, ?, ?, ?)', [m.code, m.label, m.feeBps, m.feeMin, m.feeMax]);
      await emit(conn, [{ entity: 'merchant', id: m.code, scope: null, data: { id: m.code, code: m.code, label: m.label } }]);
    }
    // The directory lets the app offer wallet codes to pay; it carries no personal data.
    await emit(conn, [{ entity: 'directory', id: 'MEMBERS', scope: null, data: { id: 'MEMBERS', codes: MEMBERS } }]);
  });
  console.log('Seed complete.');
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
