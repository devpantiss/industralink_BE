import { v2 as cloudinary } from 'cloudinary';

/**
 * Files on Cloudinary (free plan, no card needed).
 *
 * Every file is stored exactly as uploaded ("raw"), with our key as its name, and as
 * "authenticated": Cloudinary refuses a plain link to it and only serves it through a link
 * signed with our API secret. Only this server makes those links, when /files has checked our
 * own expiring link (see storage.ts), so files stay private and links still expire.
 */
export interface CloudinaryAccount {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

const AS_STORED = { resource_type: 'raw', type: 'authenticated' } as const;

export function cloudinaryStore(account: CloudinaryAccount) {
  cloudinary.config({
    cloud_name: account.cloudName,
    api_key: account.apiKey,
    api_secret: account.apiSecret,
    secure: true,
  });

  return {
    put: (key: string, data: Buffer) =>
      new Promise<void>((resolve, reject) => {
        cloudinary.uploader
          .upload_stream({ ...AS_STORED, public_id: key, overwrite: true }, (error) =>
            error ? reject(new Error(`Cloudinary upload failed: ${error.message}`)) : resolve(),
          )
          .end(data);
      }),

    /** Throws when the file does not exist. */
    async read(key: string): Promise<Buffer> {
      const url = cloudinary.url(key, { ...AS_STORED, sign_url: true });
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`File not found: ${key} (Cloudinary ${res.status})`);
      return Buffer.from(await res.arrayBuffer());
    },

    /** Deleting a file that is already gone is not an error. "invalidate" clears the CDN copy too. */
    async del(key: string): Promise<void> {
      await cloudinary.uploader.destroy(key, { ...AS_STORED, invalidate: true });
    },
  };
}
