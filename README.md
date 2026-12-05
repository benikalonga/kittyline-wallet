# Kittyline

**Mobile-first, offline-first PWA wallet for shared money.** Friends, families and small groups
pool money in **kitties** that only pay out when enough members approve, split bills fairly,
pay merchants by code, cap their monthly spending with **envelopes** and save spare change with
**round-ups**. Every payment is queued on the phone and synced when the network comes back, and
every movement is posted to a **double-entry ledger** on the server.

> Kittyline is a reference implementation, not a licensed financial service. Top-ups come from a
> **sandbox float**; connect a real payment provider before handling real money.

## Features

### Wallet & payments
* One main and one savings account per member and currency (seeded with `USD` and `CDF`).
* **Send** to another wallet code (`W_0002`) with a spending category.
* **Pay a merchant** by its code (`M_001`). The payer pays exactly the price; the merchant's fee
  (basis points with a minimum and maximum) goes to the platform fee account.
* **Sandbox top-up** from the system float, so the demo can move money end to end.

### Group kitties
* Create a kitty with 2–30 members, a currency and an **approval rule**: `MAJORITY`, `ALL` or `TWO`.
* Any member can contribute; balances are visible to every member.
* Withdrawals are **requests**: the requester counts as one approval, others vote. Money moves
  only once the rule is met; the request is rejected as soon as the rule can no longer be met.

### Bill splitting
* The payer creates a split with weights (1 = one share, 2 = a double share…).
* Parts always add up to the total: leftover cents go to the largest remainders.
* Each member settles their own part with one tap; the payer's share is settled from the start.

### Envelopes & round-ups
* Monthly cap per category (`FOOD`, `TRANSPORT`, `SCHOOL`…). Warning from 80 %;
  a **hard** envelope refuses a payment that would pass the cap.
* **Round-up** each payment to the next 1, 5 or 10 units and move the spare change into savings.
* Move money between main and savings at any time.

### Statement & ledger (online)
* **Monthly statement**: opening balance, every entry with its running balance, closing balance.
* **Ledger check** (`OPERATOR`): every currency must sum to zero across all accounts and entries.

## Domain commands

| Command | Rules enforced server-side |
| --- | --- |
| `wallet.topUp` | sandbox float only, balanced posting |
| `payment.send` | known recipient, not yourself, envelope cap, sufficient funds, optional round-up |
| `payment.merchant` | known merchant, fee from the merchant's rate within min/max, envelope cap, round-up |
| `savings.move` | own accounts only, sufficient funds |
| `member.setRoundUp` | supported steps only (0, 100, 500, 1 000 minor units) |
| `envelope.set` | cap ≥ 0 (0 removes the envelope), hard or soft |
| `kitty.create` | 2–30 known members, upper-case label, approval rule |
| `kitty.contribute` | member of the kitty, sufficient funds |
| `kitty.requestWithdrawal` / `kitty.vote` | member only, kitty holds the amount, one vote per member, pays out on approval |
| `split.create` / `split.settle` | creator included, 2–20 people, exact parts, one settlement per member |

Every posting is checked by `postingErrors`: at least two lines, whole non-zero amounts, and a
**zero sum per currency**. Accounts carry a `CHECK (balance >= 0)` except the system float.

## Data model (MariaDB)

`members`, `merchants`, `ledger_accounts` (balance, `CHECK`), `ledger_txns` → `ledger_entries`
(amount and running balance), `kitties` → `kitty_members`, `kitty_withdrawals` (votes as JSON),
`splits` → `split_parts`, `envelopes`. Money is stored in **integer minor units**.

## Sync scope

`X-Sync-Scope` = the device's **wallet code** (e.g. `W_0001`). A member receives their own
accounts and transactions plus the kitties and splits they belong to. Roles: `MEMBER`, `OPERATOR`.

## Tech stack

| Layer | Choice |
| --- | --- |
| Language | TypeScript (strict) end to end |
| Web client | React 18, React Router, Vite, `vite-plugin-pwa` (Workbox). **Mobile-first** purple theme, balance card, bottom bar with a raised Pay button, 46 px touch targets |
| Offline store | IndexedDB via Dexie (`dexie-react-hooks` live queries) |
| API | Node.js 20+, Express, Zod validation |
| Database | MariaDB 10.6+ (InnoDB, utf8mb4) via the official `mariadb` connector |
| Tests | Vitest (pure domain logic in `packages/shared`) |
| Tooling | npm workspaces, `tsx` for dev, `tsup` for server builds. **No Docker required.** |

## Offline-first sync model

```
 ┌──────────── Browser / PWA ─────────────┐          ┌──────────── API (Express) ────────────┐
 │ React UI ──reads──▶ IndexedDB (Dexie)  │          │ POST /api/sync/push                    │
 │    │                     ▲             │  push    │   for each command (in order):         │
 │    └─ command ─▶ outbox ─┼─────────────┼────────▶ │   • idempotency check (mutationId)     │
 │       (+ optimistic row) │             │          │   • Zod validation + domain rules      │
 │                          │  pull       │          │   • balanced ledger posting, ONE tx    │
 │       change log ────────┴─────────────┼◀──────── │   • append snapshots to change log     │
 └────────────────────────────────────────┘          │ GET /api/sync/pull?since=<seq>         │
                                                     └──────────────── MariaDB ───────────────┘
```

* **Commands, not row diffs**: balances are never sent by the client; the server recomputes them.
* **Exactly-once** via client UUIDs: a payment replayed after a timeout is never charged twice.
* **Optimistic UI**: pending payments show at once, flagged `_pending`, until the server confirms.
* **Visible rejections** (insufficient funds, envelope cap, kitty vote already cast) on the
  **Sync** screen, with retry or discard.
* Sync on start, `online`, tab focus and every 15 s with exponential backoff. The service worker
  never caches `/api`.

## Getting started (no Docker)

Prerequisites: **Node.js ≥ 20.11** and **MariaDB ≥ 10.6**.

```bash
npm install
cp apps/server/.env.example apps/server/.env   # replace every CAPITALISED placeholder
npm run db:migrate
npm run db:seed                                 # 6 sandbox wallets, 3 merchants
npm run dev                                     # API :4000 + PWA :5173
```

Open **More → Device & operator** to pick a wallet (`W_0001`…`W_0006`), top up from the sandbox and try
the flows. Open a second browser profile as another wallet to vote on kitty withdrawals.

| Command | What it does |
| --- | --- |
| `npm run dev` | API with hot reload + Vite dev server with `/api` proxy |
| `npm run build` | Bundles the API and the PWA |
| `npm run typecheck` | `tsc --noEmit` in every workspace |
| `npm test` | Vitest: postings, round-ups, envelopes, merchant fees, splits, approvals |
| `npm run db:migrate` | Applies `apps/server/migrations/*.sql` in order (checksummed) |
| `npm run db:seed` | Placeholder wallets and merchants, published to the change log |

## Identity & privacy

No passwords, API keys, tokens or personal data are in this repository.

* An **identity-aware gateway** (OIDC proxy, mTLS…) must inject `X-Actor-Id`, `X-Actor-Roles` and
  `X-Sync-Scope`; the *Device & operator* card sets them only for local development.
* Members and merchants are **codes only** (`W_0001`, `M_001`, `MERCHANT_LABEL_001`). The wallet
  code schema rejects anything that is not `W_` + letters/digits, so names and phone numbers
  cannot be used as identifiers. Organisation details are placeholders (`ORG_NAME`, `ORG_CONTACT`).
* `.env` is git-ignored; `.env.example` holds placeholders only. Helmet, strict CORS, 1 MB body
  limit, parameterised SQL and an append-only command log (`sync_mutations`).

## Repository layout

```
.
├── apps/server/        # Express API: migrations, ledger, domain commands, reports, sync engine
├── apps/web/           # React PWA: Dexie mirror + outbox, sync manager, screens
├── packages/shared/    # Zod schemas + pure domain logic (unit-tested)
├── .github/workflows/  # CI: typecheck, test, build
└── LICENSE             # MIT
```

## License

[MIT](./LICENSE) © 2026 benikalonga. Free to use, copy, modify, merge, publish, distribute,
sublicense and sell, for any purpose, provided the copyright and licence notice are kept.
