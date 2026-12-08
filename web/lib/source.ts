import type { ServerEvent, StartRequest } from "./contract.ts";

export type Command = "pause" | "resume" | "stop";

export interface Source {
  simulated: boolean;
  subscribe(listener: (event: ServerEvent) => void): () => void;
  start(request: StartRequest): Promise<void>;
  command(action: Command): Promise<void>;
}

export function createLiveSource(base: string): Source {
  let campaignId: string | null = null;

  async function post(path: string, body?: unknown) {
    const response = await fetch(base + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`Backend answered ${response.status} for ${path}`);
  }

  return {
    simulated: false,
    subscribe(listener) {
      let socket: WebSocket, retry: ReturnType<typeof setTimeout>, closed = false;
      const connect = () => {
        socket = new WebSocket(base.replace(/^http/, "ws") + "/ws");
        socket.onopen = () => listener({ type: "link", backend: "connected" });
        socket.onmessage = (message) => {
          let event: ServerEvent;
          try {
            event = JSON.parse(message.data) as ServerEvent;
          } catch {
            return; // ignore a malformed frame
          }
          if ((event.type === "snapshot" || event.type === "campaign") && event.campaign) campaignId = event.campaign.id;
          listener(event);
        };
        socket.onclose = () => {
          if (closed) return;
          listener({ type: "link", backend: "disconnected" });
          retry = setTimeout(connect, 2000); // the snapshot on reconnect resyncs everything
        };
      };
      connect();
      return () => { closed = true; clearTimeout(retry); socket.close(); };
    },
    start: (request) => post("/api/campaigns", request),
    command: async (action) => {
      if (!campaignId) throw new Error("No campaign to control yet.");
      await post(`/api/campaigns/${campaignId}/${action}`);
    },
  };
}
