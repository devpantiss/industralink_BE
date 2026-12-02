/**
 * Entry point on Vercel. Vercel runs the app as a function, so there is no listen() and no
 * live (WebSocket) server here: the apps fall back to refreshing chats every few seconds.
 * On your computer, `npm run dev` / `npm start` use src/server.ts as before.
 *
 * Imports the compiled app (dist/), which `npm run build` creates during the Vercel build.
 */
import { createApp } from '../dist/app.js';

export default createApp();
