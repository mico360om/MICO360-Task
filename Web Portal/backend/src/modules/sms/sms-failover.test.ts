import { describe, expect, it } from 'vitest';
import { extrasWorld } from './sms-extras-harness';

// Several SMS gateways (owner, 12 Dec 2026): the Default first; offline or a retryable failure → the next switched-on,
// tested gateway by order. A refused sign-in (401/403) doesn't fail over. The log keeps the gateway and its name.

const three = () => [
  { id: 'g1', name: 'Office phone' },
  { id: 'g2', name: 'Site phone' },
  { id: 'g3', name: 'Spare phone' },
];

async function oneSms(w: ReturnType<typeof extrasWorld>) {
  return w.service.sendSignInCode('boss', '+96899998888', 'MICO360 sign-in code: 123456. It works for 10 minutes. Never share it.');
}

describe('several gateways: sending order', () => {
  it('normally the Default sends it', async () => {
    const w = extrasWorld({ gateways: three() });
    await oneSms(w);
    expect(w.sent.map((s) => s.server)).toEqual(['https://g1']);
    expect(w.store.rows[0]).toMatchObject({ status: 'SENT', gateway: 'g1', gatewayName: 'Office phone' });
  });

  it('the Default offline (health check): gateway 2; gateway 2 offline too: gateway 3', async () => {
    const w = extrasWorld({ gateways: three() });
    w.gws[0]!.offline = true;
    await oneSms(w);
    expect(w.store.rows[0]).toMatchObject({ gateway: 'g2', gatewayName: 'Site phone' });
    w.gws[1]!.offline = true;
    await oneSms(w);
    expect(w.store.rows[1]).toMatchObject({ gateway: 'g3', gatewayName: 'Spare phone' });
    expect(w.sent.map((s) => s.server)).toEqual(['https://g2', 'https://g3']);
  });

  it('a send that fails with a retryable error goes to the next at once', async () => {
    const w = extrasWorld({ gateways: three() });
    w.down.add('https://g1');
    w.down.add('https://g2');
    await oneSms(w);
    expect(w.sent.map((s) => s.server)).toEqual(['https://g1', 'https://g2', 'https://g3']);
    expect(w.store.rows[0]).toMatchObject({ status: 'SENT', gateway: 'g3', gatewayName: 'Spare phone' });
  });

  it('a refused sign-in (401) doesn’t fail over', async () => {
    const w = extrasWorld({ gateways: three() });
    w.refused.add('https://g1');
    await oneSms(w);
    expect(w.sent.map((s) => s.server)).toEqual(['https://g1']);
    expect(w.store.rows[0]).toMatchObject({ status: 'FAILED', gateway: 'g1' });
  });

  it('only gateways whose last test passed are tried after the Default', async () => {
    const w = extrasWorld({ gateways: [{ id: 'g1', name: 'Office phone' }, { id: 'g2', name: 'Site phone', tested: false }, { id: 'g3', name: 'Spare phone' }] });
    w.down.add('https://g1');
    await oneSms(w);
    expect(w.sent.map((s) => s.server)).toEqual(['https://g1', 'https://g3']);
  });

  it('every gateway offline: tried in order anyway', async () => {
    const w = extrasWorld({ gateways: three() });
    for (const g of w.gws) g.offline = true;
    await oneSms(w);
    expect(w.sent.map((s) => s.server)).toEqual(['https://g1']);
  });

  it('a gateway’s own test SMS goes through it alone', async () => {
    const w = extrasWorld({ gateways: three() });
    await w.service.sendTest('+96891234567', 'g2');
    expect(w.sent.map((s) => s.server)).toEqual(['https://g2']);
    expect(w.store.rows[0]).toMatchObject({ kind: 'TEST', gateway: 'g2', gatewayName: 'Site phone' });
  });
});
