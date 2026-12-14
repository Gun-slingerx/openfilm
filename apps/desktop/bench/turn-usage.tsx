import React from 'react';
import { createRoot } from 'react-dom/client';
import '../shell/shell.css';
let prefs = { logs: false, changes: true, tokenUsage: false };
const listeners = new Set<(p: typeof prefs) => void>();
const reads: Array<{project: string; turnId: string}> = [];
(window as any).openfilmDesktop = {
  developer: { get: async () => prefs, onChange: (fn: (p: typeof prefs) => void) => { listeners.add(fn); return () => listeners.delete(fn); } },
  chat: { usage: async (project: string, turnId: string) => {
    reads.push({ project, turnId });
    return { input: 360, cached: 200, output: 45, requests: project === "/fixture/timeline" ? 2 : 0, partial: false };
  } },
};
(window as any).usageFixture = { reads: () => reads.length, calls: () => reads };
const { ChatProjectContext } = await import('../chat/src/lib/developer');
const { ProjectConversation, primeStoredTranscript } = await import('../chat/src/components/ProjectConversation');
const { deriveProjectTurns } = await import('../chat/src/lib/project-versions');
const id = 'local:fixture';
const items = [{ id: 'reply', kind: 'text' as const, text: 'Fixture reply.', pending: false }];
primeStoredTranscript(id, items);
function Fixture() {
  const [live, setLive] = React.useState(true);
  const turns = deriveProjectTurns([{ id, document: { path: "/fixture/timeline" }, prompt: "Fixture prompt", status: live ? "generating" : "ready", createdAt: "2026-12-14T06:00:00Z", updatedAt: "2026-12-14T06:01:00Z" } as Parameters<typeof deriveProjectTurns>[0][number]], [], id);
  return <div style={{ padding: 30 }}>
    <button onClick={() => { prefs = { ...prefs, tokenUsage: !prefs.tokenUsage }; listeners.forEach(fn => fn(prefs)); }}>开关</button>
    <button onClick={() => setLive(false)}>完成</button>
    <ChatProjectContext.Provider value="/fixture">
      <ProjectConversation turns={turns} liveAssetId={live ? id : null} liveTranscript={items} liveActive={live} liveActivity={null} />
    </ChatProjectContext.Provider>
  </div>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
