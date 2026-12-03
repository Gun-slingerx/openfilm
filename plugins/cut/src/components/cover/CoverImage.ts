import { isCoverPicture, type Clip, type Op } from '@openfilm/film/page';

/** Replace the composed cover in one edit, so a single undo restores every layer. */
export function coverImageEdits(clips: readonly Clip[], path: string): Op[] {
  const frame = clips.find(isCoverPicture);
  const ops: Op[] = clips.filter(c => c.id !== frame?.id).map(c => ({ op: 'remove', clip: c.id }));
  if (frame) ops.push(
    { op: 'set', clip: frame.id, field: 'src', value: `../../${path}` },
    { op: 'fields', clip: frame.id, fields: { box: null, style: 'object-fit: contain' } },
  );
  else ops.push({ op: 'insert', clip: { id: 'frame', src: `../../${path}`, time: [0, 1], style: 'object-fit: contain' }, track: { insert: 0 } });
  return ops;
}
