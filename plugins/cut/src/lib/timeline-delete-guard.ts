type Conversations = {
  current: string | null;
  sessions: { id: string; state?: 'running' | 'waiting' }[];
};

/** A batch can still edit another timeline in its own conversation, never an unrelated one. */
export function timelineConversationBusy(
  entry: { conversation?: string },
  conversations: Conversations | null | undefined,
): boolean {
  if (!conversations) return false;
  // Old documents have no owner yet; only their displayed conversation is relevant.
  const owner = entry.conversation ?? conversations.current;
  return conversations.sessions.some(s => s.id === owner && (s.state === 'running' || s.state === 'waiting'));
}
