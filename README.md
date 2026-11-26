# RealtimeHub channels demo

Try public, private and presence channels from two browsers. Plain static page plus one serverless function. No Laravel needed.

- `public/index.html` the demo page (uses `realtimehub-client.js` and SignalR)
- `api/token.js` the "tenant backend": holds the app secret and mints a hub token. Putting a `channels` list in the token request is what makes a channel private.

## Run locally

Create `.env` (never commit it):

```
HUB_URL=https://realtimehub.raheelshan.com
APP_KEY=...
APP_SECRET=...
```

`node dev.mjs`, then open http://localhost:3000 in two browsers.

## Deploy on Vercel

Import the repo. Add `HUB_URL`, `APP_KEY` and `APP_SECRET` as environment variables. Then add the deployed origin (for example `https://realtimehub-demo.vercel.app`, no path) to the app's allowed origins in the RealtimeHub dashboard.

## What to try

1. Connect as `alice` (room-a access) in one browser and `bob` (room-a and room-b) in another.
2. Both join `public.lobby` and chat.
3. Both join `private.room-a`. Alice tries `private.room-b` and is refused. Bob joins it.
4. Switch Token to Open and the refused join succeeds: no channel list means any channel.
5. Join `presence.office` in both and watch the member list and join/leave events.

Demo only: `api/token.js` trusts `?user=` and `?access=`. A real backend takes both from the logged-in session.
