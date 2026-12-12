// Prisma 7 — the Prisma CLI's settings (prisma generate, migrate deploy, migrate resolve…). The CLI no longer
// reads .env by itself: dotenv loads it here (values the host already set win, as before). The server's own
// connection is made in src/lib/prisma-adapter.ts. Paths are relative to this file.
import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations', seed: 'tsx prisma/seed.ts' },
  // Optional: `prisma generate` (the build) needs no database.
  datasource: { url: process.env.DATABASE_URL },
});
