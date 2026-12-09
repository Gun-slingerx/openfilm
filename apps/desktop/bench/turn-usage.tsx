import React from 'react';
import { createRoot } from 'react-dom/client';
import '../shell/shell.css';
let prefs = { logs: false, changes: true, tokenUsage: false, tokenRates: { input: 2, output: 10, cached: 0.2 } };
const listeners = new Set<(p: typeof prefs) => void>();
let reads = 0;
(window as any).openfilmDesktop = {
  developer: { get: async () => prefs, onChange: (fn: (p: typeof prefs) => void) => { listeners.add(fn); return () => listeners.delete(fn); } },
  chat: { usage: async () => { reads++; return { input: 360, cached: 200, output: 45, requests: 2, partial: false, reportedCost: null }; } },
};
(window as any).usageFixture = { reads: () => reads };
const { useTokenUsagePrefs } = await import('../chat/src/lib/developer');
const { TurnUsage } = await import('../chat/src/components/TurnUsage');
function Fixture() {
  const p = useTokenUsagePrefs();
  const [live, setLive] = React.useState(true);
  return <div style={{ padding: 30 }}>
    <button onClick={() => { prefs = { ...prefs, tokenUsage: !prefs.tokenUsage }; listeners.forEach(fn => fn(prefs)); }}>开关</button>
    <button onClick={() => setLive(false)}>完成</button>
    {p.tokenUsage && <TurnUsage project="/fixture" turnId="local:fixture" live={live} />}
  </div>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
