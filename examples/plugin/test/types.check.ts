// Not run: `npm run typecheck` compiles it with the plugin's index.d.ts. Each
// `@ts-expect-error` line must be a type error, or the check fails.
import { Model } from 'objection';
import session from '../index.js';

class Movie extends session()(Model) {
  static tableName = 'movies';

  declare id: number;
  declare title: string;
  declare createdBy: string | null;
}

export async function checks() {
  // `.session()` is there, and the result is still a Movie.
  const movie = await Movie.query().session({ userId: 'ada' }).insert({ title: 'Paper Boats' });
  const id: number = movie.id;

  // It stays after methods that change the result, like findById().
  const found = await Movie.query().findById(1).session({ userId: 'ben' });
  const title: string | undefined = found?.title;
  const count: number = await Movie.query().session({ userId: 'ben' }).patch({ title: 'X' });

  // @ts-expect-error a session needs a userId
  Movie.query().session({});
  // @ts-expect-error unknown option
  session({ createdOn: false });
  // @ts-expect-error a column name or false
  session({ createdAt: true });
  // @ts-expect-error a model without the plugin has no session()
  Model.query().session({ userId: 'ada' });

  return { id, title, count };
}
