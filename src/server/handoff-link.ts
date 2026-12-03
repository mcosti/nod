import { randomBytes } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { loopbackHost } from '../shared/loopback.ts';

export function requestCookie(request: FastifyRequest, name: string) {
  return request.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

export function createHandoffLinks(options: { origin?: string; desktop: boolean; port: number }) {
  const origin = options.origin ? new URL(options.origin) : undefined;
  if (options.desktop || origin?.protocol !== 'https:' || loopbackHost(origin.hostname))
    return undefined;
  const cookie = `nod-handoff-${options.port}`;
  const links = new Map<string, { turnId: string; holder?: string; earlier: Set<string> }>();
  const guests = new WeakMap<FastifyRequest, string>();
  const held = (token: string) =>
    [...links.values()].find((link) => link.holder === token || link.earlier.has(token));
  function end(turnId: string) {
    for (const [secret, link] of links) if (link.turnId === turnId) links.delete(secret);
  }
  return {
    end,
    mint(turnId: string) {
      end(turnId);
      if (links.size >= 50) links.delete(links.keys().next().value!);
      const secret = randomBytes(32).toString('base64url');
      links.set(secret, { turnId, earlier: new Set() });
      return `${origin.origin}/handoff/${secret}`;
    },
    turn(secret: string) {
      return links.get(secret)?.turnId;
    },
    claim(secret: string) {
      const link = links.get(secret);
      if (!link) return undefined;
      if (link.holder) link.earlier.add(link.holder);
      if (link.earlier.size > 20) link.earlier.delete(link.earlier.values().next().value!);
      link.holder = randomBytes(32).toString('base64url');
      return `${cookie}=${link.holder}; Path=/api/browser-handoff; HttpOnly; SameSite=Strict; Secure`;
    },
    admit(request: FastifyRequest) {
      const token = requestCookie(request, cookie);
      if (!token || !held(token)) return false;
      guests.set(request, token);
      return true;
    },
    guest(request: FastifyRequest) {
      return guests.has(request);
    },
    refusal(request: FastifyRequest, turnId: string) {
      const token = guests.get(request);
      if (!token) return undefined;
      const link = held(token);
      if (link?.turnId !== turnId) return 'ended' as const;
      return link.holder === token ? undefined : ('moved' as const);
    },
  };
}

export type HandoffLinks = NonNullable<ReturnType<typeof createHandoffLinks>>;
