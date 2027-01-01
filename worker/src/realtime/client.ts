import type { RealtimeHubEvent, UserRole } from '@sliding-doors/shared';
import type { Env } from '../env';

const WORKSPACE_HUB_NAME = 'default-workspace';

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
  target: { userIds?: string[]; broadcastAll?: boolean; minRole?: UserRole },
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
