import { buildApp } from './app.ts';
import { config } from './config.ts';
import { knex } from './db.ts';

const app = buildApp({ logger: true });

await app.listen({ port: config.port });

// Stops taking requests, lets the running ones finish, then closes the pool.
async function shutdown(signal: string) {
  app.log.info(`${signal}: shutting down`);
  // Don't wait forever for keep-alive connections.
  setTimeout(() => process.exit(1), 10_000).unref();
  await app.close();
  await knex.destroy();
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
