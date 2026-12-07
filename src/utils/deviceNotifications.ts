import { registerSW } from 'virtual:pwa-register';
import type { AppNotification } from '../types/exam';

const DEVICE_NOTIFS_ENABLED_KEY = 'webtutor_device_notifs_enabled_v1';
const SEEN_NOTIFS_PREFIX = 'webtutor_seen_notifs_v1:';

let swInitialized = false;

export function initPwaServiceWorker(): void {
  if (swInitialized || typeof window === 'undefined') return;
  swInitialized = true;
  try {
    registerSW({ immediate: true });
  } catch {
    // Ignore in environments where service workers are unavailable
  }
}

export function getDeviceNotificationPermission():
  | NotificationPermission
  | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export function isDeviceNotificationsEnabled(): boolean {
  try {
    const raw = localStorage.getItem(DEVICE_NOTIFS_ENABLED_KEY);
    if (raw === null) {
      return getDeviceNotificationPermission() === 'granted';
    }
    return raw === 'true';
  } catch {
    return false;
  }
}

export function setDeviceNotificationsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(DEVICE_NOTIFS_ENABLED_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage errors
  }
}

export async function requestDeviceNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  const permission = await Notification.requestPermission();
  if (permission === 'granted') {
    setDeviceNotificationsEnabled(true);
  }
  return permission;
}

function getSeenIds(uid: string): Set<string> {
  try {
    const raw = localStorage.getItem(`${SEEN_NOTIFS_PREFIX}${uid}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function saveSeenIds(uid: string, seen: Set<string>): void {
  try {
    const trimmed = Array.from(seen).slice(-120);
    localStorage.setItem(`${SEEN_NOTIFS_PREFIX}${uid}`, JSON.stringify(trimmed));
  } catch {
    // Ignore storage errors
  }
}

export async function showDeviceNotification(
  title: string,
  body: string,
  tag?: string,
  targetUrl = '/'
): Promise<boolean> {
  if (getDeviceNotificationPermission() !== 'granted') {
    return false;
  }
  if (!isDeviceNotificationsEnabled()) {
    return false;
  }

  try {
    if ('serviceWorker' in navigator) {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
      ]);
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(title, {
          body,
          icon: '/pwa-192x192.png',
          badge: '/pwa-192x192.png',
          tag: tag || `webtutor-${Date.now()}`,
          data: { url: targetUrl },
        });
        return true;
      }
    }
  } catch {
    // Fall back to direct Notification constructor
  }

  try {
    const n = new Notification(title, {
      body,
      icon: '/pwa-192x192.png',
      tag: tag || `webtutor-${Date.now()}`,
    });
    n.onclick = () => {
      window.focus();
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}

/**
 * Seeds seen IDs on first snapshot for a user without spamming historical alerts,
 * then triggers native device notifications for newly arriving unread alerts.
 */
export function processIncomingDeviceNotifications(
  uid: string,
  notifications: AppNotification[],
  initializedUsers: Set<string>
): void {
  const seen = getSeenIds(uid);
  const isFirstBatch = !initializedUsers.has(uid);
  initializedUsers.add(uid);

  if (isFirstBatch && seen.size === 0) {
    notifications.forEach((n) => seen.add(n.id));
    saveSeenIds(uid, seen);
    return;
  }

  let changed = false;
  for (const notif of notifications) {
    if (seen.has(notif.id)) continue;
    seen.add(notif.id);
    changed = true;
    if (!notif.read) {
      const targetUrl = notif.testId ? `/?testId=${notif.testId}` : '/';
      void showDeviceNotification(notif.title, notif.message, notif.id, targetUrl);
    }
  }

  if (changed) {
    saveSeenIds(uid, seen);
  }
}
