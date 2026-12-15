import { spawn } from 'node:child_process';
import { join } from 'node:path';

export interface WorkerProcess {
  stop(): void;
}

/** Run worker/facilitator.ts in Cloudflare's local runtime and resolve once /health answers. */
export async function startWorker(port: number, vars: Record<string, string>): Promise<WorkerProcess> {
  const wrangler = join(process.cwd(), 'node_modules', '.bin', 'wrangler');
  const args = ['dev', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', '0', '--show-interactive-dev-session=false'];
  for (const [name, value] of Object.entries(vars)) args.push('--var', `${name}:${value}`);
  // Its own process group, so stopping it also stops the workerd child.
  const child = spawn(wrangler, args, { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  let output = '';
  const collect = (chunk: Buffer) => {
    output = (output + chunk.toString()).slice(-8_000);
    if (process.env.WORKERD_LOGS) process.stderr.write(chunk);
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  const stop = () => {
    try {
      process.kill(-child.pid!, 'SIGTERM');
    } catch {
      // Already gone.
    }
  };

  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`wrangler dev exited early: ${output}`);
    const ready = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.ok, () => false);
    if (ready) return { stop };
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  stop();
  throw new Error(`wrangler dev did not become ready: ${output}`);
}
