import type { Table } from 'dexie';
import type { ApprovalRule, Category, CurrencyCode } from '@kittyline/shared';
import { BASE_STORES, BaseDb, type Pending } from './base';

export interface Profile { id: string; code: string; roundUpStep: number }
export interface Account { id: string; owner: string; ownerType: string; kind: 'MAIN' | 'SAVINGS'; currency: CurrencyCode; balance: number }
export interface Txn extends Pending { id: string; kind: string; currency: CurrencyCode; amount: number; from: string; to: string; category: Category | null; refId: string | null; createdAt: string }
export interface Kitty extends Pending { id: string; code: string; label: string; currency: CurrencyCode; rule: ApprovalRule; members: string[]; createdBy: string }
export interface Withdrawal extends Pending { id: string; kittyCode: string; amount: number; toMember: string; purpose: string; requestedBy: string; votes: Record<string, boolean>; status: string }
export interface Split extends Pending { id: string; creditor: string; currency: CurrencyCode; total: number; category: string; createdAt: string; parts: Array<{ member: string; amount: number; settled: boolean }> }
export interface Envelope extends Pending { id: string; category: Category; currency: CurrencyCode; monthlyCap: number; hard: boolean; spent: number; month: string }
export interface Merchant { id: string; code: string; label: string }
export interface Directory { id: string; codes: string[] }

class KittylineDb extends BaseDb {
  declare profile: Table<Profile, string>;
  declare accounts: Table<Account, string>;
  declare txns: Table<Txn, string>;
  declare kitties: Table<Kitty, string>;
  declare withdrawals: Table<Withdrawal, string>;
  declare splits: Table<Split, string>;
  declare envelopes: Table<Envelope, string>;
  declare merchants: Table<Merchant, string>;
  declare directory: Table<Directory, string>;

  constructor() {
    super('kittyline');
    this.version(1).stores({
      ...BASE_STORES,
      profile: 'id',
      accounts: 'id, owner',
      txns: 'id, createdAt, from, to',
      kitties: 'id',
      withdrawals: 'id, kittyCode, status',
      splits: 'id, createdAt',
      envelopes: 'id',
      merchants: 'id',
      directory: 'id',
    });
  }
}

export const db = new KittylineDb();

export const ENTITY_TABLES: Record<string, string> = {
  profile: 'profile',
  account: 'accounts',
  txn: 'txns',
  kitty: 'kitties',
  withdrawal: 'withdrawals',
  split: 'splits',
  envelope: 'envelopes',
  merchant: 'merchants',
  directory: 'directory',
};

export const OUTGOING = new Set(['SEND', 'MERCHANT', 'KITTY_IN', 'SPLIT_SETTLE', 'TO_SAVINGS']);
