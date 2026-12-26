import { describe, expect, it, vi } from 'vitest';
import { createSmallCopies, hasSmallCopy } from './small-copies';

const raw = Buffer.from('a big picture');
const setup = (over: Partial<Parameters<typeof createSmallCopies>[0]> = {}) => {
  const read = vi.fn(async (): Promise<Buffer | null> => raw);
  const make = vi.fn(async (): Promise<Buffer | null> => Buffer.alloc(1000));
  return { read, make, small: createSmallCopies({ read, make, ...over }) };
};

describe('small copies of attached pictures', () => {
  it('are made once, however many ask at once, and kept', async () => {
    const { small, make } = setup();
    const all = await Promise.all([small.get('a.jpg'), small.get('a.jpg'), small.get('a.jpg')]);
    await small.get('a.jpg');
    expect(all.every((b) => b?.length === 1000)).toBe(true);
    expect(make).toHaveBeenCalledTimes(1);
  });

  it('are made one at a time', async () => {
    let now = 0;
    let most = 0;
    const { small } = setup({ make: async () => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 5)); now--; return Buffer.alloc(1); } });
    await Promise.all(['a.jpg', 'b.png', 'c.webp', 'd.gif'].map((k) => small.get(k)));
    expect(most).toBe(1);
  });

  it('stay within their memory: the least recently used go first', async () => {
    const { small, make } = setup({ maxBytes: 2700 }); // two of them
    await small.get('a.jpg');
    await small.get('b.jpg');
    await small.get('a.jpg'); // used again: b is now the oldest
    await small.get('c.jpg');
    expect(make).toHaveBeenCalledTimes(3);
    await small.get('a.jpg');
    expect(make).toHaveBeenCalledTimes(3);
    await small.get('b.jpg');
    expect(make).toHaveBeenCalledTimes(4);
  });

  it('null (the picture itself is sent) for another kind of file, without the library, for a damaged picture (not tried again) and a file that is gone (tried again)', async () => {
    const a = setup();
    expect(hasSmallCopy('plan.pdf')).toBe(false);
    expect(await a.small.get('plan.pdf')).toBeNull();
    expect(a.read).not.toHaveBeenCalled();
    const b = setup({ canMake: () => false });
    expect(await b.small.get('a.jpg')).toBeNull();
    expect(b.read).not.toHaveBeenCalled();
    const make = vi.fn(async () => { throw new Error('damaged'); });
    const c = setup({ make });
    expect(await c.small.get('a.jpg')).toBeNull();
    expect(await c.small.get('a.jpg')).toBeNull();
    expect(make).toHaveBeenCalledTimes(1);
    const read = vi.fn(async () => { throw new Error('gone'); });
    const d = setup({ read });
    expect(await d.small.get('a.jpg')).toBeNull();
    expect(await d.small.get('a.jpg')).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('too many waiting: the picture itself, at once', async () => {
    let finish = () => {};
    const make = vi.fn(() => new Promise<Buffer>((r) => (finish = () => r(Buffer.alloc(1)))));
    const { small } = setup({ maxWaiting: 1, make });
    const first = small.get('a.jpg');
    expect(await small.get('b.jpg')).toBeNull();
    await vi.waitFor(() => expect(make).toHaveBeenCalled());
    finish();
    expect((await first)?.length).toBe(1);
  });
});
