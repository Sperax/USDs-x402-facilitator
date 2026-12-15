import { createServer, type Server } from 'node:http';
import { x402ExactPermit2ProxyAddress } from '@x402/evm';
import { parseTransaction } from 'viem';

/** What the proxy answers when asked for the receipt of an x402 payment transaction. */
export type ReceiptMode = 'real' | 'missing' | 'reverted';

export interface ReceiptProxy {
  url: string;
  /** Hashes of the payment transactions broadcast through the proxy. */
  payments: `0x${string}`[];
  setMode(mode: ReceiptMode): void;
  close(): void;
}

/**
 * JSON-RPC proxy that forwards everything to `target` but can hide or fail the receipt of a
 * transaction sent to x402ExactPermit2Proxy. Approvals and gas top-ups are never touched, so a
 * test can tell "the payment's outcome is unknown" apart from "the approval did not land".
 */
export async function startReceiptProxy(target: string, port: number): Promise<ReceiptProxy> {
  let mode: ReceiptMode = 'real';
  const payments: `0x${string}`[] = [];

  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString();
    const call = JSON.parse(body) as { method: string; params?: unknown[] };
    const upstream = await fetch(target, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    const answer = (await upstream.json()) as { result?: unknown };

    if (call.method === 'eth_sendRawTransaction' && typeof answer.result === 'string') {
      const sent = parseTransaction(call.params![0] as `0x${string}`);
      if (sent.to?.toLowerCase() === x402ExactPermit2ProxyAddress.toLowerCase()) {
        payments.push(answer.result as `0x${string}`);
      }
    }
    if (call.method === 'eth_getTransactionReceipt' && payments.includes(call.params![0] as `0x${string}`)) {
      if (mode === 'missing') answer.result = null;
      if (mode === 'reverted' && answer.result) answer.result = { ...answer.result, status: '0x0' };
    }
    res.setHeader('content-type', 'application/json').end(JSON.stringify(answer));
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

  return {
    url: `http://127.0.0.1:${port}`,
    payments,
    setMode: (next) => (mode = next),
    close: () => void server.close(),
  };
}
