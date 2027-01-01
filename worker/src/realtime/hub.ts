import { DurableObject } from 'cloudflare:workers';
import type { RealtimeHubEvent } from '@sliding-doors/shared';
import type { Env } from '../env';

interface SocketAttachment {
  userId: string;
  tabId: string;
  active: boolean;
  connectedAt: number;
  lastHeartbeatAt: number;
}

const MAX_SOCKETS_PER_USER = 6;
const TICKET_TTL_MS = 30_000;
const WORKSPACE_HUB_NAME = 'default-workspace';

/**
 * Single workspace-scoped Cloudflare Durable Object using the WebSocket Hibernation API.
 * - Hibernated connections bill 0 GB-s while idle.
 * - Postgres remains the sole durable source of truth; this hub delivers sub-second push signals,
 *   CSRF-safe 30s single-use WS tickets, active-tab presence, and instant force-disconnect / revocation events.
 */
export class WorkspaceRealtimeHub extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS ws_tickets (
          ticket TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          expires_at INTEGER NOT NULL
        );
      `);
    });
  }

  private pruneExpiredTickets(): void {
    this.ctx.storage.sql.exec('DELETE FROM ws_tickets WHERE expires_at <= ?', Date.now());
  }

  private issueTicket(userId: string): { ticket: string; expiresAt: number } {
    this.pruneExpiredTickets();
    const ticket = `${crypto.randomUUID()}-${crypto.randomUUID().slice(0, 8)}`;
    const expiresAt = Date.now() + TICKET_TTL_MS;
    this.ctx.storage.sql.exec(
      'INSERT INTO ws_tickets (ticket, user_id, expires_at) VALUES (?, ?, ?)',
      ticket,
      userId,
      expiresAt
    );
    return { ticket, expiresAt };
  }

  private consumeTicket(ticket: string, expectedUserId: string): boolean {
    const now = Date.now();
    this.pruneExpiredTickets();
    const rows = this.ctx.storage.sql
      .exec<{ user_id: string; expires_at: number }>(
        'SELECT user_id, expires_at FROM ws_tickets WHERE ticket = ?',
        ticket
      )
      .toArray();
    if (rows.length === 0) return false;
    const row = rows[0];
    this.ctx.storage.sql.exec('DELETE FROM ws_tickets WHERE ticket = ?', ticket);
    return row.user_id === expectedUserId && row.expires_at > now;
  }

  private getSocketsForUser(userId: string): WebSocket[] {
    const all = this.ctx.getWebSockets();
    const matched: WebSocket[] = [];
    for (const ws of all) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (att && att.userId === userId) {
        matched.push(ws);
      }
    }
    return matched;
  }

  private pushToUsers(userIds: string[], event: RealtimeHubEvent): { delivered: number } {
    const targetSet = new Set(userIds.filter(Boolean));
    if (targetSet.size === 0) return { delivered: 0 };
    const serialized = JSON.stringify(event);
    let delivered = 0;
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (!att || !targetSet.has(att.userId)) continue;
      try {
        ws.send(serialized);
        delivered += 1;
      } catch {
        try {
          ws.close(1011, 'Send failed');
        } catch {
          // ignore
        }
      }
    }
    return { delivered };
  }

  private broadcastAll(event: RealtimeHubEvent): { delivered: number } {
    const serialized = JSON.stringify(event);
    let delivered = 0;
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(serialized);
        delivered += 1;
      } catch {
        try {
          ws.close(1011, 'Send failed');
        } catch {
          // ignore
        }
      }
    }
    return { delivered };
  }

  private disconnectUser(userId: string, reason = 'Account deactivated'): { closed: number } {
    const sockets = this.getSocketsForUser(userId);
    const payload = JSON.stringify({
      type: 'force_disconnect',
      reason,
      ts: new Date().toISOString(),
    } satisfies RealtimeHubEvent);
    let closed = 0;
    for (const ws of sockets) {
      try {
        ws.send(payload);
      } catch {
        // ignore
      }
      try {
        ws.close(4001, reason.slice(0, 120));
        closed += 1;
      } catch {
        // ignore
      }
    }
    return { closed };
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // WebSocket upgrade path (already authenticated & Origin-checked by Worker route)
    if (url.pathname === '/ws') {
      const upgradeHeader = request.headers.get('Upgrade');
      if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426 });
      }
      const userId = url.searchParams.get('userId') || '';
      const ticket = url.searchParams.get('ticket') || '';
      const tabId = (url.searchParams.get('tabId') || crypto.randomUUID()).slice(0, 64);

      if (!userId || !ticket || !this.consumeTicket(ticket, userId)) {
        return new Response('Invalid or expired realtime ticket', { status: 401 });
      }

      // Enforce max open tabs per user by evicting oldest socket if exceeded
      const existing = this.getSocketsForUser(userId);
      if (existing.length >= MAX_SOCKETS_PER_USER) {
        const sorted = [...existing].sort((a, b) => {
          const attA = (a.deserializeAttachment() as SocketAttachment | null)?.connectedAt ?? 0;
          const attB = (b.deserializeAttachment() as SocketAttachment | null)?.connectedAt ?? 0;
          return attA - attB;
        });
        const overflow = sorted.slice(0, existing.length - MAX_SOCKETS_PER_USER + 1);
        for (const oldWs of overflow) {
          try {
            oldWs.close(4002, 'Too many open tabs');
          } catch {
            // ignore
          }
        }
      }

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      const now = Date.now();
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({
        userId,
        tabId,
        active: true,
        connectedAt: now,
        lastHeartbeatAt: now,
      } satisfies SocketAttachment);

      return new Response(null, { status: 101, webSocket: client });
    }

    if (request.method === 'POST' && url.pathname === '/ticket') {
      const body = (await request.json()) as { userId?: string };
      if (!body.userId) return Response.json({ error: 'userId required' }, { status: 400 });
      return Response.json(this.issueTicket(body.userId));
    }

    if (request.method === 'POST' && url.pathname === '/push') {
      const body = (await request.json()) as {
        userIds?: string[];
        broadcastAll?: boolean;
        event?: RealtimeHubEvent;
      };
      if (!body.event) return Response.json({ error: 'event required' }, { status: 400 });
      if (body.broadcastAll) {
        return Response.json(this.broadcastAll(body.event));
      }
      return Response.json(this.pushToUsers(body.userIds || [], body.event));
    }

    if (request.method === 'POST' && url.pathname === '/disconnect') {
      const body = (await request.json()) as { userId?: string; reason?: string };
      if (!body.userId) return Response.json({ error: 'userId required' }, { status: 400 });
      return Response.json(this.disconnectUser(body.userId, body.reason));
    }

    if (request.method === 'GET' && url.pathname === '/presence') {
      const activeUsers = new Set<string>();
      const connectedUsers = new Set<string>();
      const now = Date.now();
      for (const ws of this.ctx.getWebSockets()) {
        const att = ws.deserializeAttachment() as SocketAttachment | null;
        if (!att) continue;
        connectedUsers.add(att.userId);
        if (att.active && now - att.lastHeartbeatAt < 15 * 60_000) {
          activeUsers.add(att.userId);
        }
      }
      return Response.json({
        connectedUserIds: Array.from(connectedUsers),
        activeUserIds: Array.from(activeUsers),
        totalSockets: this.ctx.getWebSockets().length,
      });
    }

    return new Response('Not found', { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    try {
      const parsed = JSON.parse(message) as { type?: string; active?: boolean };
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (!att) return;
      if (parsed.type === 'ping' || parsed.type === 'presence') {
        const updated: SocketAttachment = {
          ...att,
          active: typeof parsed.active === 'boolean' ? parsed.active : att.active,
          lastHeartbeatAt: Date.now(),
        };
        ws.serializeAttachment(updated);
        if (parsed.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', ts: new Date().toISOString() } satisfies RealtimeHubEvent));
        }
      }
    } catch {
      // Ignore malformed client frames
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      // ignore
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, 'WebSocket error');
    } catch {
      // ignore
    }
  }
}

export function getRealtimeHubStub(env: Env): DurableObjectStub | null {
  if (!env.REALTIME_HUB) return null;
  const id = env.REALTIME_HUB.idFromName(WORKSPACE_HUB_NAME);
  return env.REALTIME_HUB.get(id);
}

/**
 * Best-effort push to connected WebSocket sessions via the workspace Durable Object.
 * Postgres is always written first; failures here are non-fatal because clients resync via cursors.
 */
export async function pushRealtimeEvent(
  env: Env,
  target: { userIds?: string[]; broadcastAll?: boolean },
  event: Omit<RealtimeHubEvent, 'ts'>
): Promise<void> {
  const stub = getRealtimeHubStub(env);
  if (!stub) return;
  try {
    await stub.fetch('https://realtime-hub/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...target,
        event: { ...event, ts: new Date().toISOString() },
      }),
    });
  } catch {
    // Non-fatal; clients catch up on next poll or reconnect
  }
}

export async function forceDisconnectUserSockets(env: Env, userId: string, reason?: string): Promise<void> {
  const stub = getRealtimeHubStub(env);
  if (!stub) return;
  try {
    await stub.fetch('https://realtime-hub/disconnect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, reason }),
    });
  } catch {
    // Non-fatal
  }
}
