import { eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../auth.js';
import { clientIp, rateHit } from '../authGuard.js';
import { db } from '../db/index.js';
import { channels } from '../db/schema.js';
import { env } from '../env.js';
import { publishToServer } from '../realtime.js';
import { voiceGuestsAvailable } from '../voiceGuestMedia.js';
import {
  closeVoiceGuestInvite,
  getVoiceGuestPolicy,
  issueVoiceGuestInvite,
  joinVoiceGuestInvite,
  leaveVoiceGuestSession,
  listVoiceGuestInvites,
  previewVoiceGuestInvite,
  revokeVoiceGuestSession,
  setVoiceGuestPolicy,
  voiceGuestBearer,
  VoiceGuestError,
} from '../voiceGuestStore.js';

export {
  loadVoiceGuestSession,
  loadVoiceGuestSessionById,
  type VoiceGuestSession,
} from '../voiceGuestStore.js';

const mode = z.enum(['listen', 'speak']);
const pathId = z.string().min(1).max(128);
const channel = z.object({ id: pathId });
const invite = channel.extend({ inviteId: z.string().uuid() });
const session = channel.extend({ sessionId: z.string().uuid() });
const publicCode = z.object({ code: z.string() });
const joinBody = z.object({
  nickname: z.string().trim().min(1).max(64)
    .refine((name) => !/[\p{Cc}\p{Cs}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/u.test(name)),
  retryKey: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/),
}).strict();

async function rateLimit(reply: FastifyReply, bucket: string, subject: string, max: number) {
  let seconds: number;
  try {
    seconds = await rateHit('voice-guest:' + bucket + ':' + subject, max, 60);
  } catch {
    throw new VoiceGuestError(503, 'voice guest requests unavailable');
  }
  if (seconds) {
    reply.header('Retry-After', String(seconds));
    throw new VoiceGuestError(429, 'too many voice guest requests');
  }
}

async function requireMedia() {
  if (!(await voiceGuestsAvailable().catch(() => false))) {
    throw new VoiceGuestError(503, 'voice guests unavailable');
  }
}

const admin = { preHandler: requireAuth, bodyLimit: 1024 };

export async function voiceGuestRoutes(app: FastifyInstance) {
  app.addHook('onRequest', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('Referrer-Policy', 'no-referrer');
  });

  // Avoid logging request payloads and parser error text containing credentials.
  app.setErrorHandler((error, req, reply) => {
    if (error instanceof VoiceGuestError) return reply.code(error.statusCode).send({ error: error.message });
    if (error instanceof z.ZodError) return reply.code(400).send({ error: 'invalid voice guest request' });
    const status = typeof error === 'object' && error !== null && 'statusCode' in error ? error.statusCode : undefined;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return reply.code(status).send({ error: 'invalid voice guest request' });
    }
    req.log.error('voice guest request failed');
    return reply.code(500).send({ error: 'internal error' });
  });

  app.get('/voice-guest/invites/:code', async (req, reply) => {
    await requireMedia();
    await rateLimit(reply, 'preview', clientIp(req), 60);
    return previewVoiceGuestInvite(publicCode.parse(req.params).code);
  });

  app.post('/voice-guest/invites/:code/join', { bodyLimit: 1024 }, async (req, reply) => {
    await requireMedia();
    await rateLimit(reply, 'join', clientIp(req), 15);
    const { code } = publicCode.parse(req.params);
    const { nickname, retryKey } = joinBody.parse(req.body);
    return joinVoiceGuestInvite(code, nickname, retryKey);
  });

  app.delete('/voice-guest/session', async (req, reply) => {
    const token = voiceGuestBearer(req.headers.authorization);
    if (!token) return reply.code(401).send({ error: 'unauthorized' });
    await leaveVoiceGuestSession(token);
    return reply.code(204).send();
  });

  app.get('/channels/:id/voice-guests', admin, async (req) => {
    return getVoiceGuestPolicy(channel.parse(req.params).id, req.user!.sub);
  });

  app.patch('/channels/:id/voice-guests', admin, async (req) => {
    const policy = z.object({ enabled: z.boolean(), mode }).strict().parse(req.body);
    if (policy.enabled) await requireMedia();
    const { id } = channel.parse(req.params);
    const updated = await setVoiceGuestPolicy(id, req.user!.sub, policy);
    const [current] = await db.select({ serverId: channels.serverId }).from(channels).where(eq(channels.id, id));
    if (current) await publishToServer(current.serverId, { t: 'server.invalidate', serverId: current.serverId });
    return updated;
  });

  app.post('/channels/:id/voice-guests/invites', admin, async (req, reply) => {
    const { id } = channel.parse(req.params);
    const actor = req.user!.sub;
    const body = z.object({ mode }).strict().parse(req.body);
    await requireMedia();
    await rateLimit(reply, 'issue', actor, 10);
    const guestPage = new URL('/g/', env.clientOrigin);
    const result = await issueVoiceGuestInvite(id, actor, body.mode);
    return { ...result, url: new URL(result.code, guestPage).href };
  });

  app.get('/channels/:id/voice-guests/invites', admin, async (req) => {
    return listVoiceGuestInvites(channel.parse(req.params).id, req.user!.sub);
  });

  async function endInvite(req: FastifyRequest, reply: FastifyReply, terminate: boolean) {
    const { id, inviteId } = invite.parse(req.params);
    await closeVoiceGuestInvite(id, req.user!.sub, inviteId, terminate);
    return reply.code(204).send();
  }

  app.post('/channels/:id/voice-guests/invites/:inviteId/close', admin, (req, reply) => endInvite(req, reply, false));
  app.delete('/channels/:id/voice-guests/invites/:inviteId', admin, (req, reply) => endInvite(req, reply, true));

  app.delete('/channels/:id/voice-guests/sessions/:sessionId', admin, async (req, reply) => {
    const { id, sessionId } = session.parse(req.params);
    await revokeVoiceGuestSession(id, req.user!.sub, sessionId);
    return reply.code(204).send();
  });
}
