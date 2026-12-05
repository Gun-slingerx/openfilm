/** Saving cannot be cancelled; superseded work must never start another document activation. */
export async function switchConversationDocument({ current, resolve, save, open, isCurrent }: {
  current: string; resolve: () => Promise<string>; save: () => Promise<void>;
  open: (id: string) => Promise<void>; isCurrent: () => boolean;
}): Promise<void> {
  if (!isCurrent()) return;
  const id = await resolve();
  if (!isCurrent() || id === current) return;
  await save();
  if (!isCurrent()) return;
  await open(id);
}
