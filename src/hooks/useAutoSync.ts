import { useEffect, useRef } from 'react';
import { CloudSyncTopic, subscribeCloudSync } from '../utils/syncEvents';

interface UseAutoSyncOptions {
  enabled: boolean;
  topics: CloudSyncTopic[];
  intervalMs?: number;
  minGapMs?: number;
  onSync: () => void | Promise<void>;
}

/**
 * Automatically synchronizes portal views on:
 * 1) Cross-tab / same-tab cloud mutations (instant)
 * 2) Browser tab focus / visibility return / online reconnect
 * 3) Periodic background polling while visible
 */
export function useAutoSync({
  enabled,
  topics,
  intervalMs = 15000,
  minGapMs = 2500,
  onSync,
}: UseAutoSyncOptions): void {
  const onSyncRef = useRef(onSync);
  onSyncRef.current = onSync;

  const lastRunRef = useRef(0);
  const topicsKey = topics.join(',');

  useEffect(() => {
    if (!enabled) return;

    const trigger = (bypassGap = false) => {
      if (!navigator.onLine) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      const now = Date.now();
      if (!bypassGap && now - lastRunRef.current < minGapMs) {
        return;
      }
      lastRunRef.current = now;
      Promise.resolve(onSyncRef.current()).catch(() => {
        // Silent background sync errors are surfaced by explicit actions
      });
    };

    const unsubBroadcast = subscribeCloudSync(
      topicsKey.split(',').filter(Boolean) as CloudSyncTopic[],
      () => trigger(true)
    );

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        trigger(false);
      }
    };
    const handleFocus = () => trigger(false);
    const handleOnline = () => trigger(true);

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);

    const timer = window.setInterval(() => {
      trigger(false);
    }, intervalMs);

    return () => {
      unsubBroadcast();
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
      window.clearInterval(timer);
    };
  }, [enabled, topicsKey, intervalMs, minGapMs]);
}
