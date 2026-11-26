/**
 * Small wrapper around @microsoft/signalr for RealtimeHub.
 *
 * - Fetches a hub token from YOUR backend (never put the app secret in the browser) and caches it until it expires.
 * - Connects, reconnects automatically (also when the first connection attempt fails), and reports status changes.
 * - send() delivers one message to one user in your app. Pass { eventId } to retry a failed send safely (see "Approve before delivery").
 * - Presence: getPresence() lists who is in a channel; onPresence({ channel, userId, type }) fires when someone joins or leaves.
 * - Channels: pass { channels: ['trips.21'] } to join at connect, or joinChannel()/leaveChannel() later; sendToChannel() reaches everyone in one.
 *
 * Browser:  <script src=".../signalr.js"></script> then import this file as an ES module (uses the global `signalR`).
 * Node/bundler: pass the library in:  createRealtimeClient({ signalR: await import('@microsoft/signalr'), ... })
 */

const RECONNECT_DELAYS_MS = [0, 2000, 5000, 10000, 30000];
const TOKEN_REFRESH_MARGIN_MS = 30_000;

/**
 * @param {object} opts
 * @param {string} opts.hubUrl                 e.g. "https://hub.example.com/hub/chat"
 * @param {() => Promise<{token: string, expiresAtUtc: string}>} opts.fetchToken
 *        Calls your backend, which calls POST /api/token on the hub with the app secret.
 * @param {string[]} [opts.channels]           channels to join when connecting (sent as ?channel=...). A token that lists channels must include them.
 * @param {(msg: {id:string, from:string, to?:string, channel?:string, event:string, payload:any, timestampUtc:string}) => void} [opts.onEvent]
 * @param {(p: {channel:string, userId:string, type:'join'|'leave'}) => void} [opts.onPresence]  someone joined or left a channel you are in (never yourself)
 * @param {(status: 'connecting'|'connected'|'reconnecting'|'disconnected', error?: Error) => void} [opts.onStatus]
 * @param {object} [opts.signalR]              the @microsoft/signalr module; defaults to the browser global
 * @param {number} [opts.logLevel]             a signalR.LogLevel value; defaults to Warning
 */
export function createRealtimeClient({ hubUrl, fetchToken, channels = [], onEvent = () => {}, onPresence, onStatus = () => {}, signalR, logLevel }) {
  const lib = signalR ?? globalThis.signalR;
  if (!lib) throw new Error('@microsoft/signalr is not loaded. Include its script or pass { signalR }.');

  let cached = null; // { token, expiresAt }
  let connection = null;
  let stopped = true;
  let status = 'disconnected';
  let connectLoop = null;
  const dynamic = new Set(); // joined with joinChannel(); the hub forgets them when the connection drops, so they are joined again

  const setStatus = (s, err) => {
    status = s;
    onStatus(s, err);
  };

  // SignalR calls this on every negotiate and every reconnect, so cache until shortly before expiry.
  async function getToken() {
    if (!cached || cached.expiresAt - Date.now() < TOKEN_REFRESH_MARGIN_MS) {
      const { token, expiresAtUtc } = await fetchToken();
      cached = { token, expiresAt: Date.parse(expiresAtUtc) };
    }
    return cached.token;
  }

  function build() {
    const c = new lib.HubConnectionBuilder()
      .withUrl(withChannels(hubUrl, channels), { accessTokenFactory: getToken })
      .withAutomaticReconnect(RECONNECT_DELAYS_MS)
      .configureLogging(logLevel ?? lib.LogLevel.Warning)
      .build();

    c.on('ReceiveEvent', (msg) => {
      // Presence events come from the hub itself ($ is not allowed in event names, so a client cannot fake one).
      if (onPresence && msg.from === '$server' && msg.event?.startsWith('$presence.')) {
        onPresence({ channel: msg.channel, userId: msg.payload.userId, type: msg.event.slice('$presence.'.length) });
      } else {
        onEvent(msg);
      }
    });
    c.onreconnecting((e) => setStatus('reconnecting', e));
    c.onreconnected(() => {
      setStatus('connected');
      rejoin();
    });
    c.onclose((e) => {
      if (stopped) return;
      // Automatic reconnect gave up (or the server dropped us): keep trying, forever, with backoff.
      setStatus('disconnected', e);
      cached = null; // the token may be the reason
      connect();
    });
    return c;
  }

  function rejoin() {
    for (const name of dynamic) connection.invoke('JoinChannel', name).catch(() => dynamic.delete(name));
  }

  // start() failures are NOT covered by withAutomaticReconnect, so retry them ourselves.
  function connect() {
    if (connectLoop) return connectLoop;
    connectLoop = (async () => {
      let attempt = 0;
      try {
        while (!stopped) {
          setStatus(attempt === 0 ? 'connecting' : 'reconnecting');
          try {
            await connection.start();
            if (!stopped) setStatus('connected');
            rejoin();
            return;
          } catch (e) {
            cached = null;
            if (stopped) return;
            const delay = Math.min(30_000, 1000 * 2 ** attempt++) * (0.75 + Math.random() * 0.5);
            await new Promise((r) => setTimeout(r, delay));
          }
        }
      } finally {
        connectLoop = null;
      }
    })();
    return connectLoop;
  }

  return {
    /** Resolves once connected. Keeps retrying in the background if the hub is unreachable. */
    async start() {
      if (!stopped) return;
      stopped = false;
      connection = build();
      await connect();
    },

    async stop() {
      stopped = true;
      cached = null;
      if (connection) await connection.stop();
      setStatus('disconnected');
    },

    /**
     * Send one message to one user of your app.
     *
     * Retry a failed send by passing the same eventId.
     *
     * @param {string} toUserId
     * @param {string} eventName
     * @param {any} payload
     * @param {{eventId?: string}} [options]  eventId: 1-64 characters. Defaults to a new crypto.randomUUID().
     * @returns {Promise<{id: string, timestampUtc: string, persisted: boolean, eventId: string, recordId?: string|number}>}
     *          eventId and recordId come back when the app uses "Approve before delivery"; recordId is the id your server saved it under.
     * @throws when not connected, rate limited, or the payload is rejected (message explains why). The error has .eventId,
     *         so you can retry with the same one.
     */
    async send(toUserId, eventName, payload, options = {}) {
      const eventId = options?.eventId ?? globalThis.crypto.randomUUID();
      try {
        if (status !== 'connected') throw new Error('Not connected to the hub.');
        return await connection.invoke('SendToUserWithId', toUserId, eventName, payload, eventId);
      } catch (e) {
        if (e && typeof e === 'object') e.eventId = eventId;
        throw e;
      }
    },

    /**
     * Join a channel now. Throws with the reason when the name is invalid, the token does not allow it, or the limit is reached.
     * @returns {Promise<{channel: string, count: number, users: string[]}>} who is in the channel, including you
     */
    async joinChannel(name) {
      if (status !== 'connected') throw new Error('Not connected to the hub.');
      const members = await connection.invoke('JoinChannel', name);
      dynamic.add(name);
      return members;
    },

    /**
     * Who is in a channel you are in. `count` is exact, `users` lists up to 1000.
     * @returns {Promise<{channel: string, count: number, users: string[]}>}
     */
    async getPresence(channel) {
      if (status !== 'connected') throw new Error('Not connected to the hub.');
      return connection.invoke('GetPresence', channel);
    },

    async leaveChannel(name) {
      dynamic.delete(name);
      if (status === 'connected') await connection.invoke('LeaveChannel', name);
    },

    /**
     * Send to everyone in a channel you are in (you hear it too). Messages arrive in onEvent with `channel` set and no `to`.
     * @returns {Promise<{id: string, timestampUtc: string, persisted: boolean}>}
     */
    async sendToChannel(channel, eventName, payload) {
      if (status !== 'connected') throw new Error('Not connected to the hub.');
      return connection.invoke('SendToChannel', channel, eventName, payload);
    },

    get status() {
      return status;
    },
  };
}

function withChannels(url, channels) {
  if (!channels.length) return url;
  const query = channels.map((c) => 'channel=' + encodeURIComponent(c)).join('&');
  return url + (url.includes('?') ? '&' : '?') + query;
}
