import dns, { type LookupAddress, type LookupOptions } from 'node:dns';
import net from 'node:net';

/**
 * Some internet providers' DNS (Jio, for example) refuse to look up Neon's database addresses,
 * so the database "can't be reached" on that network. When the normal lookup fails, ask
 * Cloudflare / Google DNS instead. Only the address lookup changes: the connection still uses
 * TLS and checks the database's certificate for the real host name.
 *
 * Loaded once by src/db/prisma.ts, before the first database connection.
 */
const PUBLIC_DNS = ['1.1.1.1', '8.8.8.8'];
const NOT_FOUND = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ESERVFAIL', 'EREFUSED']);

const resolver = new dns.Resolver({ timeout: 3000, tries: 2 });
resolver.setServers(PUBLIC_DNS);

type Callback = (
  err: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

const systemLookup = dns.lookup.bind(dns) as (host: string, options: LookupOptions, cb: Callback) => void;

function lookupWithFallback(
  hostname: string,
  options: LookupOptions | number | Callback,
  callback?: Callback,
) {
  const cb = (typeof options === 'function' ? options : callback) as Callback;
  const opts: LookupOptions =
    typeof options === 'function' ? {} : typeof options === 'number' ? { family: options } : (options ?? {});

  systemLookup(hostname, opts, (err, address, family) => {
    if (!err || !NOT_FOUND.has(err.code ?? '') || opts.family === 6) return cb(err, address, family);
    resolver.resolve4(hostname, (fallbackErr, addresses) => {
      if (fallbackErr || !addresses.length) return cb(err, address, family); // report the original error
      if (opts.all)
        return cb(
          null,
          addresses.map((a) => ({ address: a, family: 4 })),
        );
      cb(null, addresses[0]!, 4);
    });
  });
}

let installed = false;

export function installDnsFallback() {
  if (installed) return;
  installed = true;
  (dns as { lookup: unknown }).lookup = lookupWithFallback;
  // When a host has several addresses (IPv6 and IPv4), Node tries each for only 250 ms. On slow
  // mobile networks that is too short and every try fails (seen with Cloudinary), so wait longer.
  net.setDefaultAutoSelectFamilyAttemptTimeout(2500);
}
