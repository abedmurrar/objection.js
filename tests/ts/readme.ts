// The example of README.md. It must keep compiling.
import { defineRelations, Model } from '../../';
import { knex } from 'knex';
import { expectType } from './_utils/expect';

Model.knex(knex({ client: 'pg', connection: process.env.DATABASE_URL }));

class Movie extends Model {
  static override tableName = 'movies';

  id!: number;
  title!: string;
  directorId!: number;
}

class Person extends Model {
  static override tableName = 'people';

  id!: number;
  name!: string;

  static override relationMappings = defineRelations(() => ({
    directedMovies: {
      relation: Model.HasManyRelation,
      modelClass: Movie,
      join: { from: 'people.id', to: 'movies.directorId' },
    },
  }));
}

export async function readmeExample() {
  const people = await Person.query()
    .where('name', 'like', 'A%')
    .withGraphFetched('directedMovies');

  expectType<string>()(people[0].directedMovies[0].title);
  expectType<string>()(people[0].name);

  await Person.query().insertGraph({
    name: 'Ada Brook',
    directedMovies: [{ title: 'The Long Night' }],
  });
}
