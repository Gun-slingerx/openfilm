import type { LaunchOptions, PageNetwork } from './host.mjs';
export declare function look(args: string[], opts?: { focus?: string; checkCaptions?: boolean; verifyMix?: boolean; count?: number; full?: boolean; loudness?: number; root?: string; offline?: boolean; network?: PageNetwork; launch?: LaunchOptions }): Promise<{ ok: boolean; lines: string[]; files: string[] }>;
export declare function watchLines(file: string, fps: number, from: number, to: number, how?: { decode?: string[]; alpha?: boolean }): Promise<string[]>;
