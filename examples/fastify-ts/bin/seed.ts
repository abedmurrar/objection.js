// npm run seed: replaces the data with the seed data.
import { knex } from '../src/db.ts';

try {
  const [files] = await knex.seed.run();
  console.log(`Ran ${files.length} seed file(s)`);
} finally {
  await knex.destroy();
}
