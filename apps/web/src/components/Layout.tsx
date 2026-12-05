import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { useSyncState } from '../hooks/useSyncState';
import { syncManager } from '../sync/manager';

export interface NavItem {
  to: string;
  label: string;
  icon: string;
  primary?: boolean;
}

/** Fintech layout: gradient header, bottom bar with a raised central Pay button. */
export function Layout({ wallet, nav, children }: { wallet: string; nav: NavItem[]; children: ReactNode }) {
  const { state, pending, issues } = useSyncState();
  return (
    <div className="shell">
      <header className="top">
        <div className="who"><span className="avatar">{wallet.slice(-2)}</span><span>{wallet}</span></div>
        <button className={`net net-${state}`} onClick={() => syncManager.kick()} aria-label="Sync now">
          {state === 'offline' ? 'Offline' : state === 'syncing' ? 'Syncing' : state === 'error' ? 'Retry' : 'Online'}
          {pending > 0 && <i>{pending} queued</i>}
          {issues > 0 && <i className="bad">{issues} failed</i>}
        </button>
      </header>
      <main className="content">{children}</main>
      <nav className="bottom">
        {nav.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.to === '/'} className={n.primary ? 'pay' : ''}>
            <span className="i" aria-hidden>{n.icon}</span>
            <span>{n.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
