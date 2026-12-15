/** Harness owns the route and key. Only name the current official API alias in the composer. */
export function deepseekModelChoice<T extends { value: unknown; name?: string }>(choice: T): T {
  if (typeof choice.value !== 'string') return choice;
  try {
    const route = JSON.parse(choice.value);
    if (Array.isArray(route) && route.length === 2 && route[0] === 'deepseek-official' && route[1] === 'deepseek-flash'
      && !/Flash-\d{4}/i.test(choice.name ?? '')) {
      return { ...choice, name: 'DeepSeek V4.1-Flash-1214 · DeepSeek API' };
    }
  } catch { /* Custom model values can be plain strings. */ }
  return choice;
}
