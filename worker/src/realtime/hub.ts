import { DurableObject } from 'cloudflare:workers';
import { hasRoleAtLeast, type RealtimeHubEvent, type UserRole } from '@sliding-doors/shared';
import type { Env } from '../env';

interface SocketAttachment {
  userId: string;
  role: UserRole;
  tabId: string;
  active: boolean;
  connectedAt: number;
  lastHeartbeatAt: number;
  expiresAt: number;
}

const MAX_SOCKETS_PER_USER = 6;
const TICKET_TTL_MS = 30_000;
const MAX_SOCKET_TTL_MS = 60 * 60_000; // 1 hour max session lifetime before forced re-auth
const MAX_CLIENT_FRAME_BYTES = 2048;

/**
 * Single workspace-scoped Cloudflare Durable Object using the WebSocket Hibernation API.
 * - Hibernated connections bill 0 GB-s while idle.
 * - Postgres remains the sole durable source of truth; this hub delivers sub-second push signals,
 *   CSRF-safe 30s single-use WS tickets, active-tab presence, role-scoped pushes, and forced disconnects.
 */
export class WorkspaceRealtimeHub extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS ws_tickets (
          ticket TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'user',
          expires_at INTEGER NOT NULL
        );
      `);
      // Additive column safety if existing DO SQLite table was created prior to role column
      try {
        this.ctx.storage.sql.exec(`ALTER TABLE ws_tickets ADD COLUMN role TEXT NOT NULL DEFAULT 'user';`);
      } catch {
        // Column already exists
      }
    });
  }

  private pruneExpiredTickets(): void {
    this.ctx.storage.sql.exec('DELETE FROM ws_tickets WHERE expires_at <= ?', Date.now());
  }

  private issueTicket(userId: string, role: UserRole): { ticket: string; expiresAt: number } {
    this.pruneExpiredTickets();
    const ticket = `${crypto.randomUUID()}-${crypto.randomUUID().slice(0, 8)}`;
    const expiresAt = Date.now() + TICKET_TTL_MS;
    this.ctx.storage.sql.exec(
      'INSERT INTO ws_tickets (ticket, user_id, role, expires_at) VALUES (?, ?, ?, ?)',
      ticket,
      userId,
      role,
      expiresAt
    );
    return { ticket, expiresAt };
  }

  private consumeTicket(ticket: string, expectedUserId: string): { ok: boolean; role: UserRole } {
    const now = Date.now();
    this.pruneExpiredTickets();
    const rows = this.ctx.storage.sql
      .exec<{ user_id: string; role: string; expires_at: number }>(
        'SELECT user_id, role, expires_at FROM ws_tickets WHERE ticket = ?',
        ticket
      )
      .toArray();
    if (rows.length === 0) return { ok: false, role: 'user' };
    const row = rows[0];
    this.ctx.storage.sql.exec('DELETE FROM ws_tickets WHERE ticket = ?', ticket);
    const valid = row.user_id === expectedUserId && row.expires_at > now;
    const role: UserRole =
      row.role === 'sysadmin' ? 'sysadmin' : row.role === 'admin' ? 'admin' : 'user';
    return { ok: valid, role };
  }

  private getSocketsForUser(userId: string): WebSocket[] {
    const matched: WebSocket[] = [];
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (att && att.userId === userId) {
        matched.push(ws);
      }
    }
    return matched;
  }

  private isExpired(att: SocketAttachment, now: number): boolean {
    return typeof att.expiresAt === 'number' && att.expiresAt > 0 && now >= att.expiresAt;
  }

  private pushToUsers(userIds: string[], event: RealtimeHubEvent): { delivered: number } {
    const targetSet = new Set(userIds.filter(Boolean));
    if (targetSet.size === 0) return { delivered: 0 };
    const serialized = JSON.stringify(event);
    const now = Date.now();
    let delivered = 0;
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (!att || !targetSet.has(att.userId)) continue;
      if (this.isExpired(att, now)) {
        try {
          ws.close(4003, 'Session expired');
        } catch {
          // ignore
        }
        continue;
      }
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

  private broadcastAll(event: RealtimeHubEvent, minRole?: UserRole): { delivered: number } {
    const serialized = JSON.stringify(event);
    const now = Date.now();
    let delivered = 0;
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (!att) continue;
      if (this.isExpired(att, now)) {
        try {
          ws.close(4003, 'Session expired');
        } catch {
          // ignore
        }
        continue;
      }
      if (minRole && !hasRoleAtLeast(att.role || 'user', minRole)) {
        continue;
      }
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
    // Purge any unconsumed tickets so a deactivated/signed-out user cannot immediately reconnect
    this.ctx.storage.sql.exec('DELETE FROM ws_tickets WHERE user_id = ?', userId);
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

    if (url.pathname === '/ws') {
      const upgradeHeader = request.headers.get('Upgrade');
      if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426 });
      }
      const userId = url.searchParams.get('userId') || '';
      const ticket = url.searchParams.get('ticket') || '';
      const tabId = (url.searchParams.get('tabId') || crypto.randomUUID()).slice(0, 64);

      if (!userId || !ticket) {
        return new Response('Invalid or expired realtime ticket', { status: 401 });
      }
      const consumed = this.consumeTicket(ticket, userId);
      if (!consumed.ok) {
        return new Response('Invalid or expired realtime ticket', { status: 401 });
      }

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
        role: consumed.role,
        tabId,
        active: true,
        connectedAt: now,
        lastHeartbeatAt: now,
        expiresAt: now + MAX_SOCKET_TTL_MS,
      } satisfies SocketAttachment);

      return new Response(null, { status: 101, webSocket: client });
    }

    if (request.method === 'POST' && url.pathname === '/ticket') {
      const body = (await request.json()) as { userId?: string; role?: UserRole };
      if (!body.userId) return Response.json({ error: 'userId required' }, { status: 400 });
      const role: UserRole =
        body.role === 'sysadmin' ? 'sysadmin' : body.role === 'admin' ? 'admin' : 'user';
      return Response.json(this.issueTicket(body.userId, role));
    }

    if (request.method === 'POST' && url.pathname === '/push') {
      const body = (await request.json()) as {
        userIds?: string[];
        broadcastAll?: boolean;
        minRole?: UserRole;
        event?: RealtimeHubEvent;
      };
      if (!body.event) return Response.json({ error: 'event required' }, { status: 400 });
      if (body.broadcastAll) {
        return Response.json(this.broadcastAll(body.event, body.minRole));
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
        if (!att || this.isExpired(att, now)) continue;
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
    if (typeof message !== 'string' || message.length > MAX_CLIENT_FRAME_BYTES) return;
    try {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (!att) return;
      const now = Date.now();
      if (this.isExpired(att, now)) {
        ws.close(4003, 'Session expired');
        return;
      }
      const parsed = JSON.parse(message) as { type?: string; active?: boolean };
      if (parsed.type === 'ping' || parsed.type === 'presence') {
        const updated: SocketAttachment = {
          ...att,
          active: typeof parsed.active === 'boolean' ? parsed.active : att.active,
          lastHeartbeatAt: now,
        };
        ws.serializeAttachment(updated);
        if (parsed.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong', ts: new Date().toISOString() } satisfies RealtimeHubEvent));
        }
      }
    } catch {
      // Ignore malformed frames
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
