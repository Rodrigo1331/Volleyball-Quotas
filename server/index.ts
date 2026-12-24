import { buildApp } from './app.ts';
import { openDatabase } from './db.ts';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '127.0.0.1';
const databasePath = process.env.DATABASE_PATH ?? 'data/quotas.db';
const clientDistPath = process.env.CLIENT_DIST ?? 'client/dist';

const db = openDatabase(databasePath);
const app = await buildApp({ db, clientDistPath, logger: { level: 'info' } });
app.log.info(`Database: ${databasePath}`);

let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  app.log.info(`${signal} received, shutting down`);
  await app.close();
  db.close();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ port, host });
} catch (error) {
  app.log.error(error);
  db.close();
  process.exit(1);
}
