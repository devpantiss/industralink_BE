import { createHmac, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { del, get, put } from '@vercel/blob';
import { env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import { cloudinaryStore } from './cloudinary-store.js';

/**
 * Where uploaded files live, in this order:
 *
 * - CLOUDINARY_URL is set: private files on Cloudinary (see cloudinary-store.ts).
 * - BLOB_STORE_ID or BLOB_READ_WRITE_TOKEN is set: private files in Vercel Blob. With
 *   BLOB_STORE_ID, Vercel signs each request with its own short-lived token (no secret to keep).
 * - Otherwise (tests, or a computer without either): this server's disk (UPLOAD_DIR).
 *
 * The rest of the code calls putFile / readStoredFile / deleteFile / fileUrl and keeps only
 * the file "key" in the database. Files are never public: the API hands out signed links
 * (fileUrl) and /files reads the file from here.
 */

const cloud = env.CLOUDINARY_URL ? cloudinaryStore(env.CLOUDINARY_URL) : null;
const useBlob = !cloud && Boolean(env.BLOB_STORE_ID || env.BLOB_READ_WRITE_TOKEN);
const root = path.resolve(env.UPLOAD_DIR);

/** Keys are always created by us, e.g. "workers/<id>/docs/<uuid>.pdf". */
const KEY_PATTERN = /^[a-z]+\/[0-9a-f-]{36}\/[a-z]+\/[0-9a-f-]{36}\.(pdf|jpg|png|webp)$/;

export const isValidKey = (key: string) => KEY_PATTERN.test(key);

function checkKey(key: string) {
  if (!isValidKey(key)) throw new Error(`Invalid file key: ${key}`);
  return key;
}

const diskPath = (key: string) => path.join(root, checkKey(key));

/** On Vercel the disk is read-only: without online storage, say so clearly instead of failing with a 500. */
const uploadsOff = !cloud && !useBlob && Boolean(process.env.VERCEL);

export async function putFile(key: string, data: Buffer): Promise<void> {
  if (uploadsOff) {
    throw new AppError(503, 'UPLOADS_OFF', 'File uploads are not available yet. Please try again later.');
  }
  if (cloud) return cloud.put(checkKey(key), data);
  if (useBlob) {
    await put(checkKey(key), data, { access: 'private', addRandomSuffix: false });
    return;
  }
  const file = diskPath(key);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data);
}

/** Throws when the file does not exist. */
export async function readStoredFile(key: string): Promise<Buffer> {
  if (cloud) return cloud.read(checkKey(key));
  if (useBlob) {
    const result = await get(checkKey(key), { access: 'private' });
    if (!result || result.statusCode !== 200) throw new Error(`File not found: ${key}`);
    return Buffer.from(await new Response(result.stream).arrayBuffer());
  }
  return readFile(diskPath(key));
}

/** Deleting a file that is already gone is not an error. */
export async function deleteFile(key: string | null | undefined): Promise<void> {
  if (!key) return;
  if (cloud) return cloud.del(checkKey(key));
  if (useBlob) {
    await del(checkKey(key));
    return;
  }
  await rm(diskPath(key), { force: true });
}

// ── Signed links ──
// Files are private. The API hands out links that only work for a short time,
// the same way R2 / S3 "presigned URLs" work.

const DEFAULT_LINK_MINUTES = 60;

function sign(key: string, expires: number) {
  return createHmac('sha256', env.JWT_SECRET).update(`file:${key}:${expires}`).digest('base64url');
}

/** A link to the file that stops working after `minutes`. */
export function fileUrl(key: string, minutes = DEFAULT_LINK_MINUTES): string {
  const expires = Math.floor(Date.now() / 1000) + minutes * 60;
  return `${env.PUBLIC_URL}/files/${key}?expires=${expires}&sig=${sign(key, expires)}`;
}

/** Optional link: undefined when there is no file. */
export const optionalFileUrl = (key: string | null | undefined, minutes?: number) =>
  key ? fileUrl(key, minutes) : undefined;

export function isValidSignature(key: string, expires: number, signature: string): boolean {
  if (!Number.isInteger(expires) || expires < Date.now() / 1000) return false;
  const expected = Buffer.from(sign(key, expires));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
