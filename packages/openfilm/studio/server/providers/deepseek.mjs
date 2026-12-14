// @ts-check
import { EventEmitter } from 'node:events';
import { providerKey, readSettings } from '../keys.mjs';

// Agent credentials share the Services vault but never offer a media model.
/** @type {import('./contract.mjs').Provider} */
export const deepseek = {
  id: 'deepseek', name: 'DeepSeek', env: 'DEEPSEEK_API_KEY',
  keysUrl: 'https://platform.deepseek.com/api_keys',
  billingUrl: 'https://platform.deepseek.com/top_up',
  pricingUrl: 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing/',
  verbs: [],
  async run() { throw new Error('Use DeepSeek Harness in the chat.'); },
};

export const deepseekChanges = new EventEmitter();
export async function deepseekKey() {
  const settings = await readSettings(undefined, { strict: true });
  return providerKey(deepseek, settings)?.key ?? null;
}
