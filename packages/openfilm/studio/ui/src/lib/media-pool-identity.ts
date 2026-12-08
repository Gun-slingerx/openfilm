/** Stable physical identity across sibling documents; operations keep their document-relative paths. */
export function poolPath(base: string, path: string): string {
  const parts: string[] = [];
  for (const part of `${base}/${path}`.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

export function rebasePoolPath(path: string, from: string, to: string): string {
  const target = poolPath(from, path).split('/');
  const base = poolPath('', to).split('/').filter(Boolean);
  while (base.length && target.length && base[0] === target[0]) { base.shift(); target.shift(); }
  return [...base.map(() => '..'), ...target].join('/');
}
