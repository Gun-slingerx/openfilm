export const editModes = { fast: '极速', standard: '标准', detailed: '精细' } as const;
export type EditMode = keyof typeof editModes;
const key = 'cutflow.deepseek.edit-mode.v1';
export function readEditMode(): EditMode {
  try {
    const value = localStorage.getItem(key);
    if (value === 'fast' || value === 'detailed') return value;
  } catch {
    /* storage may be unavailable */
  }
  return 'standard';
}
export function saveEditMode(value: EditMode) {
  localStorage.setItem(key, value);
}

// Harness offers one effort per prompt. Never send an unsupported value.
export function editEffort(mode: EditMode, options?: Array<{ value: unknown; disabled?: boolean }>) {
  const value = mode === 'fast' ? 'low' : mode === 'detailed' ? 'high' : undefined;
  return value && options?.some((o) => o.value === value && !o.disabled) ? value : undefined;
}
