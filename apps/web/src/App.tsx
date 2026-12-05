import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout, type NavItem } from './components/Layout';
import { useScope } from './hooks/useScope';
import { Envelopes } from './pages/Envelopes';
import { Home } from './pages/Home';
import { Kitties } from './pages/Kitties';
import { Pay } from './pages/Pay';
import { Settings } from './pages/Settings';
import { Splits } from './pages/Splits';
import { Statement } from './pages/Statement';
import { SyncIssues } from './pages/SyncIssues';

const NAV: NavItem[] = [
  { to: '/', label: 'Home', icon: '⌂' },
  { to: '/kitties', label: 'Kitties', icon: '◍' },
  { to: '/pay', label: 'Pay', icon: '↗', primary: true },
  { to: '/splits', label: 'Split', icon: '⫽' },
  { to: '/more', label: 'More', icon: '⋯' },
];

function More() {
  return (
    <>
      <Envelopes />
      <Statement />
      <SyncIssues />
      <Settings />
    </>
  );
}

export function App() {
  const { code } = useScope();
  return (
    <Layout wallet={code} nav={NAV}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/pay" element={<Pay />} />
        <Route path="/kitties" element={<Kitties />} />
        <Route path="/splits" element={<Splits />} />
        <Route path="/more" element={<More />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
