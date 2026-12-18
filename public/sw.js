/* Service worker của Thầy Tài Toeic.
   Chỉ làm một việc: nhận thông báo đẩy (nhắc học từ vựng) và mở đúng trang khi bấm vào thông báo.
   Không lưu trang vào bộ nhớ đệm, nên không bao giờ hiện bản cũ của web. */

const PUSH_BASE = 'vocab/push';
const scopeUrl = (path) => new URL(path, self.registration.scope).href;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// iPhone bắt buộc mỗi lần nhận tin đẩy phải hiện một thông báo, không được nhận tin im lặng.
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (error) {
    data = { body: event.data ? event.data.text() : '' };
  }

  const title = data.title || 'Thầy Tài Toeic';
  const options = {
    body: data.body || 'Đến giờ học từ vựng rồi.',
    icon: scopeUrl('icons/icon-192.png'),
    badge: scopeUrl('icons/badge-96.png'),
    tag: data.tag || 'vocab-daily',
    data: { url: data.url || 'vocab' },
  };

  event.waitUntil((async () => {
    await self.registration.showNotification(title, options);
    // Số từ cần làm hiện trên icon ngoài màn hình chính (iPhone 16.4 trở lên).
    try {
      if (Number.isInteger(data.badge) && self.navigator && 'setAppBadge' in self.navigator) {
        await (data.badge > 0 ? self.navigator.setAppBadge(data.badge) : self.navigator.clearAppBadge());
      }
    } catch (error) { /* không có huy hiệu thì thôi */ }
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || 'vocab', self.registration.scope);
  // Chỉ mở trang của chính web này, kể cả khi dữ liệu thông báo bị sửa.
  const url = target.origin === new URL(self.registration.scope).origin ? target.href : scopeUrl('vocab');

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows.find((client) => new URL(client.url).origin === new URL(url).origin);
    if (open) {
      try {
        if ('navigate' in open) await open.navigate(url);
        if ('focus' in open) await open.focus();
        return undefined;
      } catch (error) { /* mở cửa sổ mới ở dưới */ }
    }
    return self.clients.openWindow(url);
  })());
});

// Máy đổi khoá thông báo (hiếm): tự đăng ký lại để khỏi mất nhắc học.
function keyToBytes(base64) {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    const { key } = await (await fetch(scopeUrl(`${PUSH_BASE}/key`), { credentials: 'same-origin' })).json();
    const subscription = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(key) });
    await fetch(scopeUrl(`${PUSH_BASE}/subscribe`), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription: subscription.toJSON(), replaces: event.oldSubscription ? event.oldSubscription.endpoint : null }),
    });
  })());
});
