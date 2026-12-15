import { config } from 'dotenv';
import { defineConfig } from 'vitest/config';

const fileEnv = config({ quiet: true }).parsed ?? {};
const testDatabaseUrl = process.env.TEST_DATABASE_URL ?? fileEnv.TEST_DATABASE_URL;
if (!testDatabaseUrl) throw new Error('TEST_DATABASE_URL is missing in .env');

export default defineConfig({
  test: {
    // Tests always use the separate test database, never the dev one.
    env: {
      ...fileEnv,
      NODE_ENV: 'test',
      DATABASE_URL: testDatabaseUrl,
      DATABASE_URL_UNPOOLED: testDatabaseUrl,
      UPLOAD_DIR: '.test-uploads',
      DEV_LOGIN: 'true',
      // Fixed, so the live-connection origin check is tested the same way everywhere.
      CORS_ORIGINS: 'http://localhost:5173',
      // Tests never reach Firebase; they use a fake sender (tests/push.test.ts).
      FIREBASE_SERVICE_ACCOUNT: '',
      // Tests keep files on disk (.test-uploads); they never reach Cloudinary.
      CLOUDINARY_URL: '',
      // Tests never send real email; codes go to the test outbox (src/modules/email/email.service.ts).
      RESEND_API_KEY: '',
      // Fixed, so the Vercel Cron route can be tested (tests/daily-tasks.test.ts).
      CRON_SECRET: 'test-cron-secret-1234',
      // Tests never reach Google; they use a fake checker (tests/google-auth.test.ts).
      GOOGLE_CLIENT_IDS: '',
    },
    globalSetup: ['./tests/global-setup.ts'],
    fileParallelism: false,
  },
});
