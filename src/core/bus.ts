import { CHANNEL_NAME, parseMessage, type Message } from './protocol';

/** Thin typed wrapper over BroadcastChannel. Invalid messages are dropped. */
export class Bus {
  private channel = new BroadcastChannel(CHANNEL_NAME);

  send(msg: Message): void {
    this.channel.postMessage(msg);
  }

  on(handler: (msg: Message) => void): () => void {
    const listener = (e: MessageEvent) => {
      const msg = parseMessage(e.data);
      if (msg) handler(msg);
    };
    this.channel.addEventListener('message', listener);
    return () => this.channel.removeEventListener('message', listener);
  }

  close(): void {
    this.channel.close();
  }
}
