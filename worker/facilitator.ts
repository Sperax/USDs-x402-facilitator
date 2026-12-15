/**
 * The facilitator on Cloudflare Workers. A single Durable Object runs the same
 * app the Node server does: pending settlements, approval locks and the
 * signer's nonces live in memory, so every request must reach one instance.
 */
import { DurableObject } from 'cloudflare:workers';
import type { Hono } from 'hono';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createFacilitator } from '../src/facilitator.js';
import { createLogger } from '../src/logger.js';
import { consoleSink } from './console-sink.js';

interface Env {
  FACILITATOR: DurableObjectNamespace<Facilitator>;
  [setting: string]: unknown;
}

export class Facilitator extends DurableObject<Env> {
  private readonly app: Hono;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const config = loadConfig(env);
    const log = createLogger(config.logLevel, consoleSink);
    this.app = createApp(createFacilitator(config, log), config, log);
  }

  async fetch(request: Request): Promise<Response> {
    const response = Promise.resolve(this.app.fetch(request));
    // A settlement that has been broadcast runs to the end even if the caller hangs up.
    this.ctx.waitUntil(response.catch(() => undefined));
    return response;
  }
}

export default {
  fetch(request, env) {
    // The rate limiter keys on X-Forwarded-For, so send only the address Cloudflare saw,
    // and drop forwarding headers a caller could use to fake the public URL.
    const headers = new Headers(request.headers);
    headers.set('x-forwarded-for', request.headers.get('cf-connecting-ip') ?? '');
    headers.delete('x-forwarded-host');
    headers.delete('x-forwarded-proto');
    return env.FACILITATOR.getByName('main').fetch(new Request(request, { headers }));
  },
} satisfies ExportedHandler<Env>;
