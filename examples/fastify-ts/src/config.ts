import fs from 'node:fs';

// Reads `.env` next to package.json, if there is one, with Node's own loader.
// Variables already set in the environment win.
const envFile = new URL('../.env', import.meta.url);

if (fs.existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

function int(name: string, fallback: number): number {
  const value = process.env[name];

  if (value === undefined || value === '') {
    return fallback;
  }

  const number = Number(value);

  if (!Number.isInteger(number)) {
    throw new Error(`${name} must be an integer, got ${JSON.stringify(value)}`);
  }

  return number;
}

export const config = {
  port: int('PORT', 3000),
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: int('DB_PORT', 5440),
    user: process.env.DB_USER || 'movies',
    // `??`: an empty DB_PASSWORD is an empty password.
    password: process.env.DB_PASSWORD ?? 'movies',
    database: process.env.DB_NAME || 'movies',
    poolMax: int('DB_POOL_MAX', 10),
  },
};
