export type StreamConnectionState = 'connected' | 'connecting' | 'reconnecting' | 'offline';

export interface SseSubscriptionOptions {
  url: string;
  getToken: () => string | null;
  onRefreshToken?: () => Promise<string | null>;
  onEvent: (eventName: string, data: unknown) => void;
  onStateChange?: (state: StreamConnectionState) => void;
}

/**
 * Establishes a resilient authenticated Server-Sent Events (SSE) subscription
 * over Fetch ReadableStream without placing JWTs in query parameters.
 */
export function startAuthenticatedSse(options: SseSubscriptionOptions): () => void {
  let stopped = false;
  let controller: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;

  const setState = (s: StreamConnectionState) => {
    if (!stopped) options.onStateChange?.(s);
  };

  async function connect() {
    if (stopped) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setState('offline');
      retryTimer = setTimeout(connect, 5000);
      return;
    }

    let token = options.getToken();
    if (!token && options.onRefreshToken) {
      token = await options.onRefreshToken().catch(() => null);
    }
    if (!token) {
      setState('offline');
      return;
    }

    setState(attempt === 0 ? 'connecting' : 'reconnecting');
    controller = new AbortController();

    try {
      const res = await fetch(options.url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'text/event-stream',
        },
        credentials: 'include',
        signal: controller.signal,
      });

      if (res.status === 401 && options.onRefreshToken) {
        const fresh = await options.onRefreshToken().catch(() => null);
        if (fresh) {
          attempt += 1;
          retryTimer = setTimeout(connect, 400);
          return;
        }
      }

      if (!res.ok || !res.body) {
        throw new Error(`SSE stream failed with HTTP ${res.status}`);
      }

      attempt = 0;
      setState('connected');

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (!stopped) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() ?? '';

        for (const block of blocks) {
          if (!block.trim()) continue;
          let eventName = 'message';
          const dataLines: string[] = [];
          for (const line of block.split(/\r?\n/)) {
            if (line.startsWith(':')) continue;
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
          }
          const rawData = dataLines.join('\n');
          let parsed: unknown = rawData;
          if (rawData) {
            try {
              parsed = JSON.parse(rawData);
            } catch {
              parsed = rawData;
            }
          }
          options.onEvent(eventName, parsed);
        }
      }
    } catch {
      if (stopped) return;
    }

    if (!stopped) {
      attempt += 1;
      const delayMs = Math.min(15_000, 1500 * Math.pow(2, Math.min(attempt - 1, 3)));
      setState(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'reconnecting');
      retryTimer = setTimeout(connect, delayMs);
    }
  }

  const onOnline = () => {
    if (stopped) return;
    if (retryTimer) clearTimeout(retryTimer);
    controller?.abort();
    attempt = 0;
    void connect();
  };

  const onOffline = () => {
    setState('offline');
    controller?.abort();
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
  }

  void connect();

  return () => {
    stopped = true;
    if (retryTimer) clearTimeout(retryTimer);
    controller?.abort();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    }
  };
}
