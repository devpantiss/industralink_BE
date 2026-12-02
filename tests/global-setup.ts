import { execSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { config } from 'dotenv';

function run(command: string, env: NodeJS.ProcessEnv) {
  try {
    execSync(command, { env, stdio: 'pipe' });
  } catch (error) {
    const output = (error as { stderr?: Buffer }).stderr?.toString().trim();
    throw new Error(`"${command}" failed. Is the database running? (npm run db:up)\n${output ?? ''}`, {
      cause: error,
    });
  }
}

/**
 * Before all tests: bring the TEST database up to date with the migrations,
 * then refill it with demo data (the seed script clears the tables first).
 */
export default function setup() {
  const fileEnv = config({ quiet: true }).parsed ?? {};
  const testDatabaseUrl = process.env.TEST_DATABASE_URL ?? fileEnv.TEST_DATABASE_URL;
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    // Both, so Prisma commands can never fall back to the online database from .env.
    DATABASE_URL: testDatabaseUrl,
    DATABASE_URL_UNPOOLED: testDatabaseUrl,
    // The seed clears this folder, so it must be the tests' own (as in vitest.config.ts).
    UPLOAD_DIR: '.test-uploads',
  };
  run('npx prisma migrate deploy', env);
  run('npx prisma db seed', env);

  // After all tests: remove files uploaded during the tests.
  return () => rmSync('.test-uploads', { recursive: true, force: true });
}
