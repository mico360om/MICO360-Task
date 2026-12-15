import { describe, it, expect } from 'vitest';
import { driverCause, uniqueTarget } from './driver-error';
import { databaseConnectionCode } from './db-connection';
import { saveConflict } from './save-retry';

// Prisma 7 (the MariaDB driver adapter): errors as the client throws them (shapes copied from real runs on
// MariaDB 11.8 and MySQL 8, values made up).
const known = (code: string, cause: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(`Database error. Code: \`${String(cause.code ?? cause.originalCode)}\`.`), {
    name: 'PrismaClientKnownRequestError',
    code,
    meta: { ...extra, driverAdapterError: { name: 'DriverAdapterError', cause } },
  });
const pool = (why: string) => known('P2039', { originalCode: '45028', kind: 'mysql', code: 45028, message: 'pool failed to retrieve a connection from pool', state: 'HY000', cause: why }, { modelName: 'User' });

describe('driverCause / uniqueTarget', () => {
  it('reads the driver’s code, words and cause', () => {
    expect(driverCause(pool('(conn:12, no: 1049, SQLState: 42000) Unknown database \'x\''))).toEqual({ kind: 'mysql', code: '45028', message: 'pool failed to retrieve a connection from pool', detail: "Unknown database 'x'" });
    expect(driverCause(new Error('plain'))).toBeNull();
    expect(driverCause({ meta: { code: '1020' } })).toBeNull();
  });

  it('names the unique index from Prisma 7’s constraint, or Prisma 5/6’s target', () => {
    expect(uniqueTarget(known('P2002', { originalCode: '1062', kind: 'UniqueConstraintViolation', constraint: { index: 'projects_code_key' } }))).toBe('projects_code_key');
    expect(uniqueTarget(known('P2002', { kind: 'UniqueConstraintViolation', constraint: { fields: ['clientId'] } }))).toBe('clientId');
    expect(uniqueTarget({ meta: { target: ['projectId', 'key'] } })).toBe('projectId,key');
    expect(uniqueTarget({ meta: { target: 'tasks_key_key' } })).toBe('tasks_key_key');
    expect(uniqueTarget({})).toBe('');
  });
});

describe('Prisma 7 errors: save conflicts and database blips', () => {
  it('MariaDB’s 1020 is a save conflict from a model call (P2039) and from raw SQL (P2010); other codes are not', () => {
    const c1020 = { originalCode: '1020', kind: 'mysql', code: 1020, message: "Record has changed since last read in table 'tasks'; try restarting transaction", state: 'HY000' };
    expect(saveConflict(known('P2039', c1020, { modelName: 'Task' }))).toBe('1020');
    expect(saveConflict(known('P2010', c1020))).toBe('1020');
    expect(saveConflict(known('P2039', { ...c1020, originalCode: '1205', code: 1205 }))).toBeNull();
    expect(saveConflict(known('P2002', { originalCode: '1062', kind: 'UniqueConstraintViolation' }))).toBeNull();
  });

  it('no connection from the pool: unreachable or refused is P1001, all connections busy is P2024', () => {
    expect(databaseConnectionCode(pool('connect ECONNREFUSED 127.0.0.1:3306'))).toBe('P1001');
    expect(databaseConnectionCode(pool('(conn:5, no: 1045, SQLState: 28000) Access denied for user'))).toBe('P1001');
    expect(databaseConnectionCode(pool('retrieve connection from pool timeout after 20001ms'))).toBe('P2024');
    expect(databaseConnectionCode(pool(''))).toBe('P2024');
    expect(databaseConnectionCode(known('P2039', { kind: 'mysql', code: 45009, message: 'socket has unexpectedly been closed' }))).toBe('P1017');
    expect(databaseConnectionCode(known('P2037', { kind: 'TooManyConnections', originalCode: '1040' }))).toBe('P2037');
    expect(databaseConnectionCode(known('P2039', { kind: 'mysql', code: 1064, message: 'syntax' }))).toBeNull();
  });
});
