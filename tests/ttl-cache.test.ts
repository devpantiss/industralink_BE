import { describe, expect, it, vi } from 'vitest';
import { TtlCache } from '../src/lib/ttl-cache.js';

describe('TtlCache', () => {
  it('keeps an answer until it expires', async () => {
    const cache = new TtlCache<number>(1000);
    const load = vi.fn(async () => 1);
    expect(await cache.get('a', load, 0)).toBe(1);
    expect(await cache.get('a', load, 999)).toBe(1);
    expect(load).toHaveBeenCalledTimes(1);
    await cache.get('a', load, 1000);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('callers at the same moment share one load', async () => {
    const cache = new TtlCache<number>(1000);
    const load = vi.fn(() => new Promise<number>((resolve) => setTimeout(() => resolve(7), 10)));
    const answers = await Promise.all([cache.get('a', load), cache.get('a', load), cache.get('a', load)]);
    expect(answers).toEqual([7, 7, 7]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('does not keep a failed load', async () => {
    const cache = new TtlCache<number>(1000);
    await expect(cache.get('a', () => Promise.reject(new Error('db down')))).rejects.toThrow('db down');
    expect(cache.size).toBe(0);
    expect(await cache.get('a', async () => 2)).toBe(2);
  });

  it('keeps different keys apart and drops the oldest past the limit', async () => {
    const cache = new TtlCache<string>(1000, 2);
    await cache.get('a', async () => 'A');
    await cache.get('b', async () => 'B');
    await cache.get('c', async () => 'C');
    expect(cache.size).toBe(2);
    const load = vi.fn(async () => 'A2');
    expect(await cache.get('a', load)).toBe('A2'); // "a" was dropped
    expect(await cache.get('c', async () => 'x')).toBe('C');
  });

  it('clear() forgets everything', async () => {
    const cache = new TtlCache<number>(1000);
    await cache.get('a', async () => 1);
    cache.clear();
    expect(await cache.get('a', async () => 2)).toBe(2);
  });
});
