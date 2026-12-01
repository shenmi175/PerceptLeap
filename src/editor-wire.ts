const hostOrigin = "https://appassets.androidplatform.net";
const sessionId = new URLSearchParams(location.search).get("session") ?? "";
const frameSize = 32_768;
const maxTransfer = 32 * 1024 * 1024;
const maxFrames = Math.ceil(maxTransfer / (frameSize - 1));
type Payload = Record<string, unknown>;
export type Message = { v: 1; session: string; id: string; type: string; payload: Payload };
type Port = { postMessage(message: string): void; onmessage?: (event: MessageEvent) => void };

// The fixture entry keeps its own legacy bridge type. Only this production
// entry has a reply port installed by WebViewCompat for the exact local origin.
const port = (window as unknown as { PerceptLeapHost?: Port }).PerceptLeapHost;
const connected = location.origin === hostOrigin && /^[0-9a-f-]{36}$/.test(sessionId) && !!port;

function record(value: unknown): value is Payload {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parse(raw: string): Message | undefined {
  try {
    const message: unknown = JSON.parse(raw);
    if (!record(message) || message.v !== 1 || message.session !== sessionId ||
      typeof message.id !== "string" || !/^[a-zA-Z0-9-]{1,72}$/.test(message.id) ||
      typeof message.type !== "string" || !record(message.payload)) return undefined;
    return message as Message;
  } catch {
    return undefined;
  }
}

let counter = 0;
export function nextId() {
  return "web-" + ++counter;
}

export function send(type: string, payload: Payload = {}, id = nextId()): boolean {
  if (!connected || !port) return false;
  const message: Message = { v: 1, session: sessionId, id, type, payload };
  const raw = JSON.stringify(message);
  if (raw.length <= frameSize) {
    port.postMessage(raw);
  } else if (raw.length <= maxTransfer) {
    const frames = [];
    for (let start = 0; start < raw.length;) {
      let end = Math.min(start + frameSize, raw.length);
      const last = raw.charCodeAt(end - 1);
      if (end < raw.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
      frames.push(raw.slice(start, end));
      start = end;
    }
    for (let index = 0; index < frames.length; index += 1) {
      port.postMessage(JSON.stringify({
        ...message,
        type: "chunk",
        payload: { index, count: frames.length, data: frames[index] },
      }));
    }
  } else {
    return false;
  }
  return true;
}

export function listen(receive: (message: Message) => void): () => void {
  if (!connected || !port) return () => undefined;
  let transfer: { id: string; count: number; pieces: string[]; size: number } | undefined;
  const handler = (event: MessageEvent) => {
    if (typeof event.data !== "string" || event.data.length > frameSize * 6 + 512) return;
    const message = parse(event.data);
    if (!message) return;
    if (message.type !== "chunk") {
      receive(message);
      return;
    }

    const { index, count, data } = message.payload;
    if (typeof index !== "number" || !Number.isInteger(index) ||
      typeof count !== "number" || !Number.isInteger(count) ||
      index < 0 || index >= count || count < 2 || count > maxFrames ||
      typeof data !== "string" || !data.length || data.length > frameSize) return;
    if (index === 0) transfer = { id: message.id, count, pieces: [], size: 0 };
    if (!transfer || transfer.id !== message.id || transfer.count !== count ||
      transfer.pieces.length !== index || transfer.size + data.length > maxTransfer) {
      transfer = undefined;
      return;
    }
    transfer.pieces.push(data);
    transfer.size += data.length;
    if (index + 1 === count) {
      const complete = parse(transfer.pieces.join(""));
      transfer = undefined;
      if (complete?.id === message.id && complete.type !== "chunk") receive(complete);
    }
  };
  port.onmessage = handler;
  return () => {
    if (port.onmessage === handler) port.onmessage = undefined;
  };
}
