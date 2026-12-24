import type { Knex } from 'knex';

// A part of the schema of the objection docs (see /guide/example-schema):
// movies, the people who act in and direct them, and reviews.

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('people', (table) => {
    table.increments('id').primary();
    table.string('name').notNullable();
  });

  await knex.schema.createTable('movies', (table) => {
    table.increments('id').primary();
    table.string('title').notNullable();
    table.integer('releaseYear');
    table.integer('directorId').references('people.id').onDelete('SET NULL');
    table.jsonb('metadata');
  });

  // For the genre filter of the list, `whereJsonSupersetOf('metadata:genres',
  // ...)`. objection compares the expression `metadata #> '{genres}'`, not the
  // column, and PostgreSQL only uses an index on the same expression: an index
  // on `metadata` itself wouldn't be used. jsonb_path_ops serves only `@>`,
  // and is smaller and faster for it than the default operator class.
  await knex.raw(
    "CREATE INDEX movies_genres_index ON movies USING gin ((metadata #> '{genres}') jsonb_path_ops)",
  );

  await knex.schema.createTable('movie_actors', (table) => {
    table.integer('movieId').notNullable().references('movies.id').onDelete('CASCADE');
    table.integer('personId').notNullable().references('people.id').onDelete('CASCADE');
    table.string('characterName');
    table.integer('billingOrder');
    table.primary(['movieId', 'personId']);
  });

  await knex.schema.createTable('reviews', (table) => {
    table.increments('id').primary();
    table.integer('movieId').notNullable().references('movies.id').onDelete('CASCADE');
    table.integer('score').notNullable();
    table.text('body');
    // timestamptz: a moment, the same in every time zone.
    table.timestamp('createdAt', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.index(['movieId']);
  });
}

export async function down(knex: Knex): Promise<void> {
  for (const table of ['reviews', 'movie_actors', 'movies', 'people']) {
    await knex.schema.dropTableIfExists(table);
  }
}
