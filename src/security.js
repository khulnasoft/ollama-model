import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const isPrivateV4 = (address) => {
  const [a, b] = address.split('.').map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
};

const isPrivateV6 = (address) => {
  const value = address.toLowerCase();
  if (value === '::' || value === '::1') return true;
  if (value.startsWith('fc') || value.startsWith('fd') || value.startsWith('fe80')) return true;
  const mapped = value.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  return mapped ? isPrivateV4(mapped[1]) : false;
};

const isPrivate = (address) =>
  (isIP(address) === 4 ? isPrivateV4 : isPrivateV6)(address);

export async function assertSafeEndpoint(raw, allowed = []) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Invalid URL');
  }

  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Only HTTP(S) endpoints are allowed');
  }
  if (url.username || url.password) {
    throw new Error('Credentials in endpoint URLs are not allowed');
  }

  const normalized = url.href.replace(/\/$/, '');
  if (allowed.some((entry) => entry.replace(/\/$/, '') === normalized)) return url;

  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) {
    if (isPrivate(host)) throw new Error('Private or loopback IP endpoints are not allowed');
    return url;
  }

  const addresses = await lookup(host, { all: true });
  if (addresses.some(({ address }) => isPrivate(address))) {
    throw new Error('Endpoint resolves to a private or loopback address');
  }
  return url;
}
