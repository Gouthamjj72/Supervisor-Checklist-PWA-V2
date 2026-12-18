export type CloudSyncTopic =
  | 'sessions'
  | 'outlets'
  | 'config'
  | 'open_issues'
  | 'factory'
  | 'manager'
  | 'assignments'
  | 'all';

const CHANNEL_NAME = 'srlb_cloud_sync_v1';
const STORAGE_KEY = 'srlb_cloud_sync_ping';
const WINDOW_EVENT_NAME = 'srlb:cloud-sync';

let channel: BroadcastChannel | null = null;

function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return null;
  }
  if (!channel) {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
    } catch {
      return null;
    }
  }
  return channel;
}

export function notifyCloudSync(topic: CloudSyncTopic | CloudSyncTopic[]): void {
  if (typeof window === 'undefined') return;
  const topics = Array.isArray(topic) ? topic : [topic];
  const payload = { topics, ts: Date.now() };

  window.dispatchEvent(new CustomEvent(WINDOW_EVENT_NAME, { detail: payload }));

  const ch = getChannel();
  if (ch) {
    try {
      ch.postMessage(payload);
    } catch {
      // Ignore BroadcastChannel post failure
    }
  }

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function subscribeCloudSync(
  topics: CloudSyncTopic[],
  onMatch: () => void
): () => void {
  if (typeof window === 'undefined') return () => {};

  const matches = (incoming?: CloudSyncTopic[]) => {
    if (!Array.isArray(incoming) || incoming.length === 0) return false;
    if (topics.includes('all') || incoming.includes('all')) return true;
    return incoming.some((t) => topics.includes(t));
  };

  const handleWindowEvent = (ev: Event) => {
    const custom = ev as CustomEvent<{ topics?: CloudSyncTopic[] }>;
    if (matches(custom.detail?.topics)) {
      onMatch();
    }
  };

  const handleChannelMessage = (ev: MessageEvent<{ topics?: CloudSyncTopic[] }>) => {
    if (matches(ev.data?.topics)) {
      onMatch();
    }
  };

  const handleStorageEvent = (ev: StorageEvent) => {
    if (ev.key !== STORAGE_KEY || !ev.newValue) return;
    try {
      const parsed = JSON.parse(ev.newValue) as { topics?: CloudSyncTopic[] };
      if (matches(parsed.topics)) {
        onMatch();
      }
    } catch {
      // Ignore malformed storage payload
    }
  };

  window.addEventListener(WINDOW_EVENT_NAME, handleWindowEvent);
  window.addEventListener('storage', handleStorageEvent);
  const ch = getChannel();
  ch?.addEventListener('message', handleChannelMessage);

  return () => {
    window.removeEventListener(WINDOW_EVENT_NAME, handleWindowEvent);
    window.removeEventListener('storage', handleStorageEvent);
    ch?.removeEventListener('message', handleChannelMessage);
  };
}
