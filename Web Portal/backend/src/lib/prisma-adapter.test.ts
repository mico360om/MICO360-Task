import { describe, it, expect } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { mariadbConfig, prismaAdapter } from './prisma-adapter';

// Prisma 7 — DATABASE_URL (mysql://…) becomes the MariaDB driver's pool settings (MariaDB and MySQL 8).
describe('mariadbConfig: DATABASE_URL as the driver’s settings', () => {
  it('reads host, port, user, password and database (percent-encoded parts decoded), with Prisma 5/6’s waits', () => {
    expect(mariadbConfig('mysql://u116_tasks:p%40ss%3Aw%2Frd@localhost:3306/u116_tasks')).toEqual({
      host: 'localhost',
      port: 3306,
      user: 'u116_tasks',
      password: 'p@ss:w/rd',
      database: 'u116_tasks',
      connectionLimit: 10,
      acquireTimeout: 10_000,
      connectTimeout: 5_000,
    });
  });

  it('takes connection_limit, pool_timeout and connect_timeout (seconds) from the address', () => {
    expect(mariadbConfig('mysql://u:p@db:3307/x?connection_limit=4&pool_timeout=20&connect_timeout=9')).toMatchObject({ port: 3307, connectionLimit: 4, acquireTimeout: 20_000, connectTimeout: 9_000 });
  });

  it('a socket instead of host and port; TLS only when asked (strict checks the certificate); public key retrieval only when asked', () => {
    const s = mariadbConfig('mysql://u:p@localhost/x?socket=/run/mysqld/mysqld.sock');
    expect(s).toMatchObject({ socketPath: '/run/mysqld/mysqld.sock' });
    expect(s).not.toHaveProperty('host');
    expect(mariadbConfig('mysql://u:p@h/x')).not.toHaveProperty('ssl');
    expect(mariadbConfig('mysql://u:p@h/x?sslaccept=strict').ssl).toEqual({ rejectUnauthorized: true });
    expect(mariadbConfig('mysql://u:p@h/x?sslaccept=accept_invalid_certs').ssl).toEqual({ rejectUnauthorized: false });
    expect(mariadbConfig('mysql://u:p@h/x')).not.toHaveProperty('allowPublicKeyRetrieval');
    expect(mariadbConfig('mysql://u:p@h/x?allowPublicKeyRetrieval=true').allowPublicKeyRetrieval).toBe(true);
  });

  it('refuses an address that is not mysql:// — and never repeats it (it holds the password)', () => {
    expect(() => mariadbConfig('postgres://u:secret@h/x')).toThrow(/mysql:\/\//);
    expect(() => mariadbConfig('not a url secret')).toThrow(/valid address/);
    try {
      mariadbConfig('postgres://u:secret@h/x');
    } catch (err) {
      expect(String((err as Error).message)).not.toMatch(/secret/);
    }
  });

  it('without DATABASE_URL the client is made, and its calls fail plainly', async () => {
    const client = new PrismaClient({ adapter: prismaAdapter(undefined) });
    await expect(client.$queryRaw`SELECT 1`).rejects.toThrow(/DATABASE_URL is not set/);
  });
});
