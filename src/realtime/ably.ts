import { waitUntil } from '@vercel/functions';
import { createHttpClient } from '@ably/pubsub-server';
import { env } from '../config/env.js';
import type { User } from '../generated/prisma/client.js';
import { logger } from '../lib/logger.js';

/**
 * Live events through Ably, for hosts that can't keep a WebSocket open (Vercel).
 *
 * With ABLY_API_KEY set, every live event (see live-hub.ts) is also published to an Ably
 * channel, and the apps listen there instead of /ws:
 *   user:<userId>        one person (workers, and each HR user)
 *   company:<companyId>  every HR user of the company
 *   everyone             platform switches (messaging on/off)
 * The apps get a short-lived token (GET /live/token) that may only listen to their own
 * channels. The database stays the truth; a lost event only means a later refresh.
 */

// Ably's server package (accounts billed by monthly users must use it; devices use pubsub-device).
const rest = env.ABLY_API_KEY ? createHttpClient({ key: env.ABLY_API_KEY }) : null;

export const ablyEnabled = rest !== null;

export const liveChannel = {
  user: (userId: string) => `user:${userId}`,
  company: (companyId: string) => `company:${companyId}`,
  everyone: 'everyone',
} as const;

/** Sends one event. Never throws; on Vercel the function stays alive until it is out. */
export function publishLive(channel: string, event: { type: string }) {
  if (!rest) return;
  const work = rest.channels
    .get(channel)
    .publish(event.type, event)
    .catch((error: unknown) => logger.warn({ err: error, channel }, 'Ably publish failed'));
  waitUntil(work);
}

/** The channels this person may listen to. Admins get none (no live chat for admins). */
export function channelsFor(user: Pick<User, 'id' | 'role' | 'companyId'>): string[] {
  if (user.role === 'worker') return [liveChannel.user(user.id), liveChannel.everyone];
  if (user.role === 'employer' && user.companyId) {
    return [liveChannel.user(user.id), liveChannel.company(user.companyId), liveChannel.everyone];
  }
  return [];
}

/** One hour; the apps ask for a new one by themselves (the session is checked again then). */
const TOKEN_TTL_MS = 60 * 60 * 1000;

/** A signed token request the apps hand to Ably: listen only, only to their own channels. */
export async function createLiveToken(user: Pick<User, 'id' | 'role' | 'companyId'>) {
  if (!rest) return null;
  const channels = channelsFor(user);
  const capability = Object.fromEntries(channels.map((channel) => [channel, ['subscribe']]));
  const tokenRequest = await rest.auth.createTokenRequest({
    clientId: user.id,
    capability: JSON.stringify(capability),
    ttl: TOKEN_TTL_MS,
  });
  return { tokenRequest, channels };
}
