import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const plugin = require('../../plugins/with-boot-receiver.js') as {
  applyBootReceiver(m: unknown): { manifest: Record<string, any> };
  receiverJava(pkg: string): string;
};

const manifest = () => ({ manifest: { $: {}, 'uses-permission': [{ $: { 'android:name': 'android.permission.INTERNET' } }], application: [{ $: {}, activity: [] }] } });

describe('with-boot-receiver: start on boot', () => {
  it('adds the permission and one receiver for BOOT_COMPLETED', () => {
    const m = plugin.applyBootReceiver(plugin.applyBootReceiver(manifest())).manifest;
    const perms = m['uses-permission'].map((p: any) => p.$['android:name']);
    expect(perms.filter((p: string) => p === 'android.permission.RECEIVE_BOOT_COMPLETED')).toHaveLength(1);
    const receivers = m.application[0].receiver;
    expect(receivers).toHaveLength(1);
    expect(receivers[0].$).toMatchObject({ 'android:name': '.BootReceiver', 'android:exported': 'true' });
    const actions = receivers[0]['intent-filter'][0].action.map((a: any) => a.$['android:name']);
    expect(actions).toContain('android.intent.action.BOOT_COMPLETED');
  });
  it('the receiver opens MainActivity in the app’s own package', () => {
    const java = plugin.receiverJava('com.mico360.roomdisplay');
    expect(java).toContain('package com.mico360.roomdisplay;');
    expect(java).toContain('new Intent(context, MainActivity.class)');
  });
});
