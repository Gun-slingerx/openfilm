import { isCoverPicture, type Clip, type Op } from '@openfilm/film/page';

/** Replace the composed cover in one edit, so a single undo restores every layer. */
export function coverImageEdits(clips: readonly Clip[], path: string): Op[] {
  const frame = clips.find(isCoverPicture);
  const ops: Op[] = clips.filter(c => c.id !== frame?.id).map(c => ({ op: 'remove', clip: c.id }));
  if (frame) ops.push(
    { op: 'fields', clip: frame.id, fields: {attrs: {...frame.attrs, 'data-cover-original-src': frame.attrs?.['data-cover-original-src'] ?? frame.src}} },
    { op: 'set', clip: frame.id, field: 'src', value: `../../${path}` },
    { op: 'fields', clip: frame.id, fields: { box: null, style: 'object-fit: contain' } },
  );
  else ops.push({ op: 'insert', clip: { id: 'frame', src: `../../${path}`, time: [0, 1], style: 'object-fit: contain' }, track: { insert: 0 } });
  return ops;
}

/** Foreground-only edits: no operation may address the original picture. */
export function coverPackagingEdits(clips: readonly Clip[], layers: readonly Clip[]): Op[] {
  const ids = new Set(clips.filter(isCoverPicture).map(c => c.id));
  if (layers.some(c => ids.has(c.id) || isCoverPicture(c))) throw new Error('包装图层不能替换底图');
  return [
    ...clips.filter(c => !ids.has(c.id) && (c.id.startsWith('cover-packaging-') || c.id === 'look')).map(c => ({op:'remove' as const,clip:c.id})),
    ...[...layers].reverse().map(clip => ({op:'insert' as const,clip,track:{insert:0}})),
  ];
}
