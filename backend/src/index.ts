import { createApp } from './app.js';
import { env } from './config/env.js';
import { closePool } from './db/pool.js';
import { startAiChatScheduler, stopAiChatScheduler } from './services/ai/personaChat.js';

const app = createApp();

const server = app.listen(env.PORT, '0.0.0.0', () => {
  console.log(`FindOne API listening on http://0.0.0.0:${env.PORT} (${env.NODE_ENV})`);
  startAiChatScheduler();
});

async function shutdown() {
  stopAiChatScheduler();
  server.close(async () => {
    await closePool();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
