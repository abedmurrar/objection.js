# Ternary relationships

A ternary relationship joins three tables through one join table. The [example schema](/guide/example-schema.md) has none, so this recipe adds the crew of a movie: a person works on a movie as an editor, a composer or in another job, and can have several jobs on one movie.

```js
await knex.schema.createTable('jobs', (table) => {
  table.increments('id').primary();
  table.string('name').notNullable();
});

await knex.schema.createTable('movie_crew', (table) => {
  table.integer('movieId').unsigned().notNullable().references('movies.id').onDelete('CASCADE');
  table.integer('personId').unsigned().notNullable().references('people.id').onDelete('CASCADE');
  table.integer('jobId').unsigned().notNullable().references('jobs.id').onDelete('CASCADE');
  table.boolean('credited').notNullable().defaultTo(true);
  table.primary(['movieId', 'personId', 'jobId']);
});
```

<!-- doc-test: run
await knex('jobs').insert([{ name: 'editor' }, { name: 'composer' }]);
await knex('movie_crew').insert([
  { movieId: 1, personId: 2, jobId: 1, credited: true },
  { movieId: 1, personId: 2, jobId: 2, credited: true },
  { movieId: 1, personId: 3, jobId: 2, credited: false },
]);
-->

`credited` is an extra column of the join table. Each pair of the three tables gets a `ManyToManyRelation` through `movie_crew`, and the join table gets a model of its own, with a `BelongsToOneRelation` to each table:

```js
class Job extends Model {
  static tableName = 'jobs';

  static relationMappings = () => ({
    people: {
      relation: Model.ManyToManyRelation,
      modelClass: Person,
      join: {
        from: 'jobs.id',
        through: { from: 'movie_crew.jobId', to: 'movie_crew.personId', extra: ['credited'] },
        to: 'people.id'
      }
    }
  });
}

class MovieCrew extends Model {
  static tableName = 'movie_crew';
  static idColumn = ['movieId', 'personId', 'jobId'];

  static relationMappings = () => ({
    movie: {
      relation: Model.BelongsToOneRelation,
      modelClass: Movie,
      join: { from: 'movie_crew.movieId', to: 'movies.id' }
    },
    person: {
      relation: Model.BelongsToOneRelation,
      modelClass: Person,
      join: { from: 'movie_crew.personId', to: 'people.id' }
    },
    job: {
      relation: Model.BelongsToOneRelation,
      modelClass: Job,
      join: { from: 'movie_crew.jobId', to: 'jobs.id' }
    }
  });
}

// Next to the relations of the example schema's Movie and Person:
class CrewMovie extends Movie {
  static relationMappings = () => ({
    ...Movie.relationMappings(),
    crew: {
      relation: Model.ManyToManyRelation,
      modelClass: Person,
      join: {
        from: 'movies.id',
        through: { from: 'movie_crew.movieId', to: 'movie_crew.personId', extra: ['credited'] },
        to: 'people.id'
      }
    },
    crewRows: {
      relation: Model.HasManyRelation,
      modelClass: MovieCrew,
      join: { from: 'movies.id', to: 'movie_crew.movieId' }
    }
  });
}
```

The `ManyToManyRelation`s give two of the three tables. `crew` has a person once for each job, as a join row is a person and a job:

::: code-group

```js [String]
const movie = await CrewMovie.query().findById(1).withGraphFetched('crew');
console.log(movie.crew.map((person) => person.name));
```

```js [Object]
const movie = await CrewMovie.query().findById(1).withGraphFetched({ crew: true });
console.log(movie.crew.map((person) => person.name));
```

:::

To get all three, query the join table's model, with its relations. The rows of one movie, with the person and the job of each:

::: code-group

```js [String]
const crew = await MovieCrew.query()
  .where('movieId', 1)
  .withGraphFetched('[person, job]')
  .orderBy(['personId', 'jobId']);

for (const row of crew) {
  console.log(`${row.person.name}: ${row.job.name}${row.credited ? '' : ' (uncredited)'}`);
}
```

```js [Object]
const crew = await MovieCrew.query()
  .where('movieId', 1)
  .withGraphFetched({ person: true, job: true })
  .orderBy(['personId', 'jobId']);

for (const row of crew) {
  console.log(`${row.person.name}: ${row.job.name}${row.credited ? '' : ' (uncredited)'}`);
}
```

:::

Or the same in one query with `joinRelated()`, selecting the columns of each table:

::: code-group

```js [String]
const crew = await MovieCrew.query()
  .select('person.name as personName', 'job.name as jobName', 'movie_crew.credited')
  .joinRelated('[person, job]')
  .where('movie_crew.movieId', 1)
  .orderBy('personName');
```

```js [Object]
const crew = await MovieCrew.query()
  .select('person.name as personName', 'job.name as jobName', 'movie_crew.credited')
  .joinRelated({ person: true, job: true })
  .where('movie_crew.movieId', 1)
  .orderBy('personName');
```

:::

```sql
select "person"."name" as "personName", "job"."name" as "jobName", "movie_crew"."credited" from "movie_crew" inner join "people" as "person" on "person"."id" = "movie_crew"."personId" inner join "jobs" as "job" on "job"."id" = "movie_crew"."jobId" where "movie_crew"."movieId" = 1 order by "personName" asc
```

A join row is written with the join table's model, as the `relate()` of a `ManyToManyRelation` only sets two of the three columns:

```js
await MovieCrew.query().insert({ movieId: 1, personId: 4, jobId: 2, credited: false });
```

The issue that brought ternary relationships up is [Vincit/objection.js#179](https://github.com/Vincit/objection.js/issues/179).
