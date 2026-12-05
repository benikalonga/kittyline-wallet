-- Wallet ledger, kitties, splits and envelopes. Every money movement is a balanced posting.
-- People are wallet codes (W_0001); there are no names, phone numbers or addresses.

CREATE TABLE IF NOT EXISTS members (
  code VARCHAR(16) NOT NULL PRIMARY KEY,
  round_up_step INT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS merchants (
  code VARCHAR(16) NOT NULL PRIMARY KEY,
  label VARCHAR(40) NOT NULL,
  fee_bps SMALLINT UNSIGNED NOT NULL,
  fee_min INT UNSIGNED NOT NULL,
  fee_max INT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- owner_type SYSTEM accounts (float, fees) may go negative; customer accounts may not.
CREATE TABLE IF NOT EXISTS ledger_accounts (
  id VARCHAR(48) NOT NULL PRIMARY KEY,
  owner_type ENUM('MEMBER', 'KITTY', 'MERCHANT', 'SYSTEM') NOT NULL,
  owner_code VARCHAR(16) NOT NULL,
  kind ENUM('MAIN', 'SAVINGS', 'FEES', 'FLOAT') NOT NULL,
  currency CHAR(3) NOT NULL,
  balance BIGINT NOT NULL DEFAULT 0,
  KEY idx_account_owner (owner_code),
  CONSTRAINT chk_no_overdraft CHECK (owner_type = 'SYSTEM' OR balance >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ledger_txns (
  id CHAR(36) NOT NULL PRIMARY KEY,
  kind VARCHAR(24) NOT NULL,
  currency CHAR(3) NOT NULL,
  amount BIGINT NOT NULL,
  from_code VARCHAR(16) NOT NULL,
  to_code VARCHAR(16) NOT NULL,
  category VARCHAR(16) NULL,
  ref_id CHAR(36) NULL,
  created_by VARCHAR(64) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  meta JSON NULL,
  KEY idx_txn_from (from_code, created_at),
  KEY idx_txn_to (to_code, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ledger_entries (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  txn_id CHAR(36) NOT NULL,
  account_id VARCHAR(48) NOT NULL,
  amount BIGINT NOT NULL,
  balance_after BIGINT NOT NULL,
  KEY idx_entry_account (account_id, id),
  CONSTRAINT fk_entry_txn FOREIGN KEY (txn_id) REFERENCES ledger_txns (id),
  CONSTRAINT fk_entry_account FOREIGN KEY (account_id) REFERENCES ledger_accounts (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kitties (
  code VARCHAR(16) NOT NULL PRIMARY KEY,
  label VARCHAR(40) NOT NULL,
  currency CHAR(3) NOT NULL,
  rule ENUM('MAJORITY', 'ALL', 'TWO') NOT NULL,
  created_by VARCHAR(16) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kitty_members (
  kitty_code VARCHAR(16) NOT NULL,
  member_code VARCHAR(16) NOT NULL,
  PRIMARY KEY (kitty_code, member_code),
  KEY idx_kitty_member (member_code),
  CONSTRAINT fk_km_kitty FOREIGN KEY (kitty_code) REFERENCES kitties (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kitty_withdrawals (
  id CHAR(36) NOT NULL PRIMARY KEY,
  kitty_code VARCHAR(16) NOT NULL,
  amount BIGINT NOT NULL,
  to_member VARCHAR(16) NOT NULL,
  purpose VARCHAR(16) NOT NULL,
  requested_by VARCHAR(16) NOT NULL,
  votes JSON NOT NULL,
  status ENUM('PENDING', 'APPROVED', 'REJECTED', 'FAILED') NOT NULL DEFAULT 'PENDING',
  txn_id CHAR(36) NULL,
  CONSTRAINT fk_kw_kitty FOREIGN KEY (kitty_code) REFERENCES kitties (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS splits (
  id CHAR(36) NOT NULL PRIMARY KEY,
  creditor VARCHAR(16) NOT NULL,
  currency CHAR(3) NOT NULL,
  total BIGINT NOT NULL,
  category VARCHAR(16) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS split_parts (
  split_id CHAR(36) NOT NULL,
  member_code VARCHAR(16) NOT NULL,
  amount BIGINT NOT NULL,
  settled_txn CHAR(36) NULL,
  PRIMARY KEY (split_id, member_code),
  KEY idx_part_member (member_code),
  CONSTRAINT fk_part_split FOREIGN KEY (split_id) REFERENCES splits (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS envelopes (
  member_code VARCHAR(16) NOT NULL,
  category VARCHAR(16) NOT NULL,
  currency CHAR(3) NOT NULL,
  monthly_cap BIGINT NOT NULL,
  hard TINYINT(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (member_code, category, currency)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
