import { describe, expect, it } from 'vitest';
import { settleLogEntry } from '../../src/facilitator.js';

const requirements = {
  network: 'eip155:42161',
  asset: '0xD74f5255D557944cf7Dd0E45FF521520002D5748',
  amount: '1000000000000000',
  payTo: '0x40252CFDF8B20Ed757D61ff157719F33Ec332402',
};
const payer = '0x1111111111111111111111111111111111111111';

describe('settleLogEntry', () => {
  // A third of the settles in one production run came back success:false and
  // the log line carried only `success: false`, so nobody could tell why the
  // seller then answered 402.
  it('logs why an unsuccessful settle failed, at warn level', () => {
    const entry = settleLogEntry(requirements, {
      success: false,
      errorReason: 'transaction_failed',
      errorMessage: 'execution reverted at https://rpc.example/v2/secret-key',
      payer,
      transaction: '',
      network: 'eip155:42161',
    });
    expect(entry.level).toBe('warn');
    expect(entry.fields).toMatchObject({ success: false, errorReason: 'transaction_failed', payer });
    expect(String(entry.fields.errorMessage)).not.toContain('secret-key');
  });

  it('logs a successful settle at info level without error fields', () => {
    const entry = settleLogEntry(requirements, {
      success: true,
      payer,
      transaction: '0xabc',
      network: 'eip155:42161',
    });
    expect(entry.level).toBe('info');
    expect(entry.fields).toMatchObject({ success: true, transaction: '0xabc' });
    expect(entry.fields).not.toHaveProperty('errorReason');
  });
});
