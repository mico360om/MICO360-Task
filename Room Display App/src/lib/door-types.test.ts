import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// The server's DoorStatus and this app's copy must not drift apart. Skipped when the server's code isn't next to
// the app (the app folder copied on its own).
const SERVER = resolve(__dirname, '../../../Web Portal/backend/src/modules/rooms/room-door.ts');
const APP = resolve(__dirname, 'door-types.ts');

/** The top-level field names of `export interface <name> { … }`. */
function fields(source: string, name: string): string[] {
  const start = source.indexOf(`export interface ${name} {`);
  if (start < 0) throw new Error(`no interface ${name}`);
  let depth = 0;
  let i = source.indexOf('{', start);
  const out: string[] = [];
  let line = '';
  // The depth where the line began: a field whose type runs over several lines (room: {…}) still counts.
  let lineDepth = 1;
  for (; i < source.length; i++) {
    const ch = source[i]!;
    if (ch === '{') depth++;
    if (ch === '}') depth--;
    if (depth === 0) break;
    if (ch === '\n') {
      const m = /^\s{2}([a-zA-Z]+)\??:/.exec(line);
      if (m && lineDepth === 1) out.push(m[1]!);
      line = '';
      lineDepth = depth;
    } else line += ch;
  }
  return out.sort();
}

describe.skipIf(!existsSync(SERVER))('door types: the same as the server', () => {
  const server = existsSync(SERVER) ? readFileSync(SERVER, 'utf8') : '';
  const app = readFileSync(APP, 'utf8');
  it('DoorStatus has the same fields', () => {
    expect(fields(app, 'DoorStatus')).toEqual(fields(server, 'DoorStatus'));
  });
  it('DoorBooking has the same fields', () => {
    expect(fields(app, 'DoorBooking')).toEqual(fields(server, 'DoorBooking'));
  });
  it('DoorStaff ("Who are you?") has the same fields', () => {
    expect(fields(app, 'DoorStaff')).toEqual(fields(server, 'DoorStaff'));
  });
  it('the door actions are the same', () => {
    expect(server).toContain("export type DoorAction = 'BOOK_NOW' | 'CHECK_IN' | 'END_EARLY' | 'EXTEND';");
    expect(app).toContain("export type DoorAction = 'BOOK_NOW' | 'CHECK_IN' | 'END_EARLY' | 'EXTEND';");
  });
});
