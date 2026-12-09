import { afterEach, describe, expect, it, vi } from 'vitest';

// A fake Cloudinary: records what the store asks for, never goes online.
const calls = vi.hoisted(() => ({ config: [] as unknown[], upload: [] as unknown[], destroy: [] as unknown[], uploaded: [] as Buffer[] }));

vi.mock('cloudinary', () => ({
  v2: {
    config: (options: unknown) => calls.config.push(options),
    url: (key: string, options: { sign_url?: boolean; type?: string; resource_type?: string }) =>
      `https://res.cloudinary.test/${options.resource_type}/${options.type}/${options.sign_url ? 's--sig--/' : ''}${key}`,
    uploader: {
      upload_stream: (options: { public_id: string }, done: (error?: { message: string }) => void) => {
        calls.upload.push(options);
        return {
          end: (data: Buffer) => {
            calls.uploaded.push(data);
            if (options.public_id.includes('fail')) done({ message: 'quota reached' });
            else done();
          },
        };
      },
      destroy: async (key: string, options: unknown) => {
        calls.destroy.push([key, options]);
        return { result: 'ok' };
      },
    },
  },
}));

const { cloudinaryStore } = await import('../src/modules/files/cloudinary-store.js');
const { env } = await import('../src/config/env.js');

const KEY = 'workers/11111111-1111-1111-1111-111111111111/docs/22222222-2222-2222-2222-222222222222.pdf';
const store = cloudinaryStore({ cloudName: 'demo-cloud', apiKey: 'key', apiSecret: 'secret' });

afterEach(() => vi.unstubAllGlobals());

describe('Cloudinary file storage', () => {
  it('uses the account and keeps files private, stored exactly as uploaded', async () => {
    expect(calls.config[0]).toEqual({ cloud_name: 'demo-cloud', api_key: 'key', api_secret: 'secret', secure: true });

    await store.put(KEY, Buffer.from('%PDF-1.4 test'));
    expect(calls.upload.at(-1)).toEqual({ resource_type: 'raw', type: 'authenticated', public_id: KEY, overwrite: true });
    expect(calls.uploaded.at(-1)?.toString()).toBe('%PDF-1.4 test');
  });

  it('reports a failed upload instead of pretending it worked', async () => {
    await expect(store.put('fail/key.pdf', Buffer.from('x'))).rejects.toThrow('Cloudinary upload failed: quota reached');
  });

  it('reads a file through a signed link', async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response('file bytes', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const data = await store.read(KEY);
    expect(data.toString()).toBe('file bytes');
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`https://res.cloudinary.test/raw/authenticated/s--sig--/${KEY}`);
  });

  it('throws when the file is missing, so /files answers 404', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
    await expect(store.read(KEY)).rejects.toThrow('File not found');
  });

  it('deletes the file and its CDN copy', async () => {
    await store.del(KEY);
    expect(calls.destroy.at(-1)).toEqual([KEY, { resource_type: 'raw', type: 'authenticated', invalidate: true }]);
  });

  it('tests never use the real Cloudinary account', () => {
    expect(env.CLOUDINARY_URL).toBeNull();
  });
});
