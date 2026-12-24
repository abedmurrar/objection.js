// npm run migrate: runs the migrations that haven't run yet.
import { knex } from '../src/db.ts';

try {
  const [batch, files] = await knex.migrate.latest();
  console.log(files.length === 0 ? 'Already up to date' : `Batch ${batch}: ${files.join(', ')}`);
} finally {
  await knex.destroy();
}
