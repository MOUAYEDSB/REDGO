import { requireSupabase } from './supabase';

export type LiveSyncEvent =
  | 'mission_created'
  | 'mission_updated'
  | 'order_updated'
  | 'ride_updated'
  | 'notification_updated';

type ListenerEntry = {
  events: Set<LiveSyncEvent>;
  handler: (event: LiveSyncEvent, payload?: Record<string, unknown>) => void;
};

const listeners = new Set<ListenerEntry>();
let sharedChannel: any = null;
let isSubscribed = false;
let pendingBroadcasts: Array<{ event: LiveSyncEvent; payload?: Record<string, unknown> }> = [];

function ensureSharedChannel() {
  if (sharedChannel) return sharedChannel;
  try {
    const client = requireSupabase();
    const channel = client.channel('redgo-live-sync', {
      config: { broadcast: { self: true } },
    });

    const allEvents: LiveSyncEvent[] = [
      'mission_created',
      'mission_updated',
      'order_updated',
      'ride_updated',
      'notification_updated',
    ];

    for (const evt of allEvents) {
      channel.on('broadcast', { event: evt }, (msg: any) => {
        const data = (msg?.payload ?? undefined) as Record<string, unknown> | undefined;
        listeners.forEach((entry) => {
          if (entry.events.has(evt)) {
            try {
              entry.handler(evt, data);
            } catch {
              // Ignorer les erreurs de callback
            }
          }
        });
      });
    }

    channel.subscribe((status: string) => {
      if (status === 'SUBSCRIBED') {
        isSubscribed = true;
        const queued = pendingBroadcasts.splice(0, pendingBroadcasts.length);
        for (const item of queued) {
          void channel.send({
            type: 'broadcast',
            event: item.event,
            payload: item.payload ?? {},
          });
        }
      } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR') {
        isSubscribed = false;
      }
    });

    sharedChannel = channel;
    return sharedChannel;
  } catch {
    return null;
  }
}

/**
 * Diffuse un événement temps réel instantané via Supabase Realtime Broadcast
 * (indépendant des publications postgres_changes et des filtres RLS).
 */
export function broadcastLiveEvent(
  event: LiveSyncEvent,
  payload?: Record<string, unknown>,
): void {
  const ch = ensureSharedChannel();
  if (!ch) return;
  if (!isSubscribed) {
    pendingBroadcasts.push({ event, payload });
    return;
  }
  void ch.send({
    type: 'broadcast',
    event,
    payload: payload ?? {},
  });
}

/**
 * S'abonne aux événements temps réel diffusés sur 'redgo-live-sync'.
 */
export function subscribeLiveEvents(
  events: LiveSyncEvent[],
  handler: (event: LiveSyncEvent, payload?: Record<string, unknown>) => void,
): () => void {
  const entry: ListenerEntry = {
    events: new Set(events),
    handler,
  };
  listeners.add(entry);
  ensureSharedChannel();

  return () => {
    listeners.delete(entry);
  };
}
