// The demo's "tenant backend". It holds the app secret and mints short-lived hub tokens.
// DEMO ONLY: it trusts ?user= and ?access=. A real backend derives both from the logged-in session.
// This is the one line that makes a channel private: the `channels` list in the token request.

const PUBLIC_ROOMS = ['public.lobby', 'presence.office'];
const PRIVATE_ROOMS = { a: 'private.room-a', b: 'private.room-b' };
const USER_ID = /^[A-Za-z0-9_\-.]{1,32}$/;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const { HUB_URL, APP_KEY, APP_SECRET } = process.env;
  if (!HUB_URL || !APP_KEY || !APP_SECRET) return res.status(500).json({ error: 'Server is not configured.' });

  const q = req.query ?? Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  const user = String(q.user ?? '');
  if (!USER_ID.test(user)) return res.status(400).json({ error: 'Name must be 1-32 chars of A-Z a-z 0-9 _ - .' });

  const body = { appKey: APP_KEY, userId: user, ttlSeconds: 900 };
  if (q.mode !== 'open') {
    // Scoped token: the hub refuses every join that is not on this list.
    const access = String(q.access ?? '').split(',').map((k) => PRIVATE_ROOMS[k]).filter(Boolean);
    body.channels = [...PUBLIC_ROOMS, ...access];
  } // Open token: no list, so the user may join any channel name.

  const hub = await fetch(`${HUB_URL.replace(/\/$/, '')}/api/token`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${APP_SECRET}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!hub.ok) return res.status(502).json({ error: `The hub refused the token request (HTTP ${hub.status}).` });
  const { token, expiresAtUtc } = await hub.json();
  res.status(200).json({ token, expiresAtUtc, hubUrl: `${HUB_URL.replace(/\/$/, '')}/hub/chat`, channels: body.channels ?? null });
}
