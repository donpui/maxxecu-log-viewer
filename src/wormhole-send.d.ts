// The parts of github:donpui/wormhole-send this app uses; the package is plain JavaScript.
declare module 'wormhole-send' {
  export class Client {
    constructor(options: {
      rendezvousURL: string;
      transitRelayURL: string;
      transitRelayAddress?: string;
      passPhraseComponentLength?: number;
    });
  }
  export function sendFile(
    client: Client,
    file: File,
    options?: {
      signal?: AbortSignal;
      onCode?: (code: string) => void;
      progressFunc?: (sent: bigint, total: bigint) => void;
    },
  ): Promise<{ code?: string; result: { OK: boolean; Error: Error | null } }>;
  export const TransferType: { TransferFile: number; TransferDirectory: number; TransferText: number };
  export interface IncomingMessage {
    Name: string;
    Type: number;
    TransferBytes: number;
    save(write: (chunks: AsyncIterable<Uint8Array<ArrayBuffer>>) => Promise<void>): Promise<void>;
    reject(): Promise<void>;
  }
  export function receive(client: Client, code: string, options?: { signal?: AbortSignal }): Promise<IncomingMessage>;
}
declare module 'wormhole-send/web/awake.js' {
  export function keepAwake(on: boolean): void;
}
