const expect = require('expect.js');
const { Model, fn, raw } = require('../../../');

// Rows whose id is a UUID that the database gives them, like `DEFAULT (uuid())`. MySQL
// doesn't return it: its insert id is 0. That was taken as the id, so the rows of a graph
// were related to no row, and `insertAndFetch()` read any row with `id = 0`, which is
// every text that starts with a letter for MySQL.
module.exports = (session) => {
  const { knex } = session;

  class Studio extends Model {
    static tableName = 'dbUuidStudios';
    static relationMappings = () => ({
      movies: {
        relation: Model.HasManyRelation,
        modelClass: Movie,
        join: { from: 'dbUuidStudios.id', to: 'dbUuidMovies.studioId' },
      },
    });
  }

  class Actor extends Model {
    static tableName = 'dbUuidActors';
  }

  class Movie extends Model {
    static tableName = 'dbUuidMovies';
    static relationMappings = () => ({
      studio: {
        relation: Model.BelongsToOneRelation,
        modelClass: Studio,
        join: { from: 'dbUuidMovies.studioId', to: 'dbUuidStudios.id' },
      },
      actors: {
        relation: Model.ManyToManyRelation,
        modelClass: Actor,
        join: {
          from: 'dbUuidMovies.id',
          through: { from: 'dbUuidCasts.movieId', to: 'dbUuidCasts.actorId' },
          to: 'dbUuidActors.id',
        },
      },
    });
  }

  class Seat extends Model {
    static tableName = 'dbUuidSeats';
    static relationMappings = () => ({
      neighbors: {
        relation: Model.HasManyRelation,
        modelClass: Seat,
        join: { from: 'dbUuidSeats.id', to: 'dbUuidSeats.seatId' },
      },
    });
  }

  const TABLES = ['dbUuidCasts', 'dbUuidMovies', 'dbUuidActors', 'dbUuidStudios', 'dbUuidSeats'];
  const UUID = session.isPostgres()
    ? '(gen_random_uuid()::text)'
    : session.isMySql()
      ? '(uuid())'
      : '(lower(hex(randomblob(16))))';

  async function dropTables(tables) {
    for (const table of tables) {
      await knex.schema.dropTableIfExists(table);
    }
  }

  const isUuid = (value) => /^[0-9a-f-]{32,36}$/.test(value);

  async function errorOf(query) {
    try {
      await query;
    } catch (err) {
      return err;
    }
    throw new Error('should not get here');
  }

  describe('ids that the database gives, and that are no numbers', () => {
    before(async () => {
      await dropTables(TABLES);

      for (const name of ['dbUuidStudios', 'dbUuidActors', 'dbUuidMovies']) {
        await knex.schema.createTable(name, (table) => {
          table.string('id', 36).primary().defaultTo(knex.raw(UUID));
          table.string('name').unique();

          if (name === 'dbUuidStudios') {
            table.string('city');
          }

          if (name === 'dbUuidMovies') {
            table.string('studioId', 36);
          }
        });
      }

      await knex.schema.createTable('dbUuidCasts', (table) => {
        table.string('movieId', 36).notNullable();
        table.string('actorId', 36).notNullable();
      });

      await knex.schema.createTable('dbUuidSeats', (table) => {
        table.increments('id');
        table.string('name');
        table.integer('seatId');
      });
    });

    after(() => dropTables(TABLES));

    beforeEach(async () => {
      for (const table of TABLES) {
        await knex(table).delete();
      }

      // Rows that MySQL finds with `id = 0`.
      await knex('dbUuidStudios').insert({ id: 'another', name: 'another' });
      await knex('dbUuidMovies').insert({ id: 'another', name: 'another' });
    });

    const idOf = async (Class, name) => (await knex(Class.tableName).where({ name }).first()).id;

    it('insert() should return them', async () => {
      const one = await Studio.query(knex).insert({ name: 'a' });
      const more = await Studio.query(knex).insert([{ name: 'b' }, { name: 'c' }]);

      expect(isUuid(one.id)).to.equal(true);
      expect(new Set([one, ...more].map((it) => it.id)).size).to.equal(3);

      for (const { id, name } of [one, ...more]) {
        expect(id).to.equal(await idOf(Studio, name));
      }
    });

    it('insertAndFetch() should fetch the new rows', async () => {
      const one = await Movie.query(knex).insertAndFetch({ name: 'a' });
      const more = await Movie.query(knex).insertAndFetch([{ name: 'b' }, { name: 'c' }]);

      expect([one, ...more].map((it) => ({ ...it, id: isUuid(it.id) }))).to.eql(
        ['a', 'b', 'c'].map((name) => ({ id: true, name, studioId: null })),
      );
    });

    it('a given id and the one of a hook should win', async () => {
      class HookStudio extends Studio {
        $beforeInsert() {
          this.id ??= `hook-${this.name}`;
        }
      }

      const studios = await HookStudio.query(knex).insert([
        { id: 'given', name: 'a' },
        { name: 'b' },
      ]);

      expect(studios.map((it) => it.id)).to.eql(['given', 'hook-b']);
      expect(await idOf(Studio, 'a')).to.equal('given');
      expect(await idOf(Studio, 'b')).to.equal('hook-b');
    });

    for (const method of ['insertGraph', 'upsertGraph', 'insertGraphAndFetch']) {
      it(`${method}() should relate the rows by them`, async () => {
        const inserted = await Studio.query(knex)[method]([
          { name: 'a', movies: [{ name: 'a1', actors: [{ name: 'x' }, { name: 'y' }] }] },
          { name: 'b', movies: [{ name: 'b1' }, { name: 'b2' }] },
        ]);

        expect(inserted).to.have.length(2);
        for (const { id, name } of inserted) {
          expect(id).to.equal(await idOf(Studio, name));
        }

        const studios = await Studio.query(knex)
          .whereIn('name', ['a', 'b'])
          .orderBy('name')
          .withGraphFetched('movies(byName).actors(byName)')
          .modifiers({ byName: (query) => query.orderBy('name') });

        expect(
          studios.map(({ movies }) =>
            movies.map(({ name, actors }) => [name, actors.map((it) => it.name)]),
          ),
        ).to.eql([
          [['a1', ['x', 'y']]],
          [
            ['b1', []],
            ['b2', []],
          ],
        ]);
      });
    }

    it('insertGraph() should relate a new row to a new belongs-to-one row', async () => {
      const movie = await Movie.query(knex).insertGraph({ name: 'a', studio: { name: 's' } });

      expect(movie.studioId).to.equal(await idOf(Studio, 's'));
      expect((await Movie.query(knex).findById(movie.id)).studioId).to.equal(movie.studioId);
    });

    it('insert() through a relation should relate the new row', async () => {
      const movie = await Movie.query(knex).insert({ name: 'a' });
      const studio = await movie.$relatedQuery('studio', knex).insert({ name: 's' });
      const actor = await movie.$relatedQuery('actors', knex).insert({ name: 'x' });

      expect((await Movie.query(knex).findById(movie.id)).studioId).to.equal(studio.id);
      expect(await knex('dbUuidCasts')).to.eql([{ movieId: movie.id, actorId: actor.id }]);
    });

    describe('with onConflict()', () => {
      // MySQL, and MariaDB with the mysql2 driver, can't return them.
      const returnsIds = !session.isMySql() || knex.client.driverName === 'mariadb';

      it('merge() should return the id of the existing row and leave it', async () => {
        for (const row of [{ name: 'another' }, { name: 'another', city: 'Oslo' }]) {
          const studio = await Studio.query(knex).insert(row).onConflict('name').merge();

          expect(studio.id).to.equal(returnsIds ? 'another' : undefined);
          expect(await idOf(Studio, 'another')).to.equal('another');
        }

        expect((await Studio.query(knex).findById('another')).city).to.equal('Oslo');
      });

      it('should return the id of a new row', async () => {
        const merged = await Studio.query(knex).insert({ name: 'a' }).onConflict('name').merge();
        const added = await Studio.query(knex).insert({ name: 'b' }).onConflict('name').ignore();

        for (const { id, name } of [merged, added]) {
          expect(id).to.equal(returnsIds ? await idOf(Studio, name) : undefined);
        }
      });

      it('ignore() should return no id for a row that is there', async () => {
        const studio = await Studio.query(knex).insert({ name: 'another' }).onConflict().ignore();

        expect(studio.id).to.equal(undefined);
        expect(await knex(Studio.tableName)).to.have.length(1);
      });

      it('a given id should win', async () => {
        const studio = await Studio.query(knex)
          .insert({ id: 'given', name: 'a' })
          .onConflict('id')
          .merge();

        expect(studio.id).to.equal('given');
        expect(await idOf(Studio, 'a')).to.equal('given');
      });
    });

    describe('when the app writes them as SQL', () => {
      const uuid = () => raw(UUID.slice(1, -1));

      it('insert() should return them', async () => {
        const one = await Studio.query(knex).insert({ id: uuid(), name: 'a' });
        const more = await Studio.query(knex).insert([
          { id: uuid(), name: 'b' },
          { id: 'given', name: 'c' },
          { id: uuid(), name: 'd' },
        ]);

        expect([one, ...more].map((it) => isUuid(it.id))).to.eql([true, true, false, true]);

        for (const { id, name } of [one, ...more]) {
          expect(id).to.equal(await idOf(Studio, name));
        }
      });

      it('insertAndFetch() should fetch the new row', async () => {
        const movie = await Movie.query(knex).insertAndFetch({ id: uuid(), name: 'a' });
        expect(movie).to.eql({ id: await idOf(Movie, 'a'), name: 'a', studioId: null });
      });

      it('insertGraph() and upsertGraph() should relate the rows by them', async () => {
        await Studio.query(knex).insertGraph({
          id: uuid(),
          name: 'a',
          movies: [
            { id: uuid(), name: 'b', actors: [{ id: uuid(), name: 'c' }] },
            { id: uuid(), name: 'd' },
          ],
        });
        await Movie.query(knex).upsertGraph(
          [
            {
              id: await idOf(Movie, 'd'),
              studio: { id: uuid(), name: 'e' },
              actors: [{ name: 'f' }],
            },
          ],
          { insertMissing: true, unrelate: true },
        );

        const studios = await Studio.query(knex)
          .whereNot('id', 'another')
          .orderBy('name')
          .withGraphFetched('movies.actors');

        expect(
          studios.map(({ name, movies }) => [
            name,
            movies.map((movie) => [movie.name, movie.actors.map((actor) => actor.name)]),
          ]),
        ).to.eql([
          ['a', [['b', ['c']]]],
          ['e', [['d', ['f']]]],
        ]);
      });

      it('should not be numbered from the first one', async () => {
        const seats = await Seat.query(knex).insert([
          { id: raw('300 + 1'), name: 'a' },
          { id: raw('200 + 1'), name: 'b' },
        ]);
        const mixed = await Seat.query(knex).insert([
          { id: raw('400 + 1'), name: 'c' },
          { name: 'd' },
        ]);

        expect((await knex('dbUuidSeats').orderBy('name')).slice(0, 3).map((it) => it.id)).to.eql([
          301, 201, 401,
        ]);

        for (const seat of [...seats, ...mixed]) {
          // MySQL returns no ids of several rows whose ids are SQL.
          if (!session.isMySql() || seat.id !== undefined) {
            expect(Number(seat.id)).to.equal(await idOf(Seat, seat.name));
          }
        }
      });

      it('insertGraph() should relate the rows by numbers too', async () => {
        await Seat.query(knex).insertGraph([
          { id: raw('600 + 1'), name: 'a', neighbors: [{ name: 'b' }] },
          { id: raw('500 + 1'), name: 'c', neighbors: [{ name: 'd' }] },
        ]);

        const rows = await knex('dbUuidSeats').whereIn('name', ['b', 'd']).orderBy('name');
        expect(rows.map((it) => it.seatId)).to.eql([601, 501]);
      });
    });

    it('should work in a transaction and with a schema', async () => {
      const { database } = knex.client.config.connection;
      const query = (trx) =>
        session.isMySql() ? Studio.query(trx).withSchema(database) : Studio.query(trx);
      const studio = await knex.transaction((trx) => query(trx).insert({ name: 'a' }));

      expect(studio.id).to.equal(await idOf(Studio, 'a'));
    });

    if (session.isMySql()) {
      describe('on MySQL', () => {
        const created = [];

        afterEach(() => dropTables(created.splice(0)));

        // Tables of their own for each test, as objection reads the id column of a
        // table once.
        async function createScreens(name, addId) {
          const screens = `dbUuid${name}Screens`;
          const posters = `dbUuid${name}Posters`;

          class Poster extends Model {
            static tableName = posters;
          }

          class Screen extends Model {
            static tableName = screens;
            static relationMappings = () => ({
              posters: {
                relation: Model.HasManyRelation,
                modelClass: Poster,
                join: { from: `${screens}.id`, to: `${posters}.screenId` },
              },
              parent: {
                relation: Model.BelongsToOneRelation,
                modelClass: Screen,
                join: { from: `${screens}.parentId`, to: `${screens}.id` },
              },
            });
          }

          created.push(posters, screens);
          await dropTables([posters, screens]);
          await knex.schema.createTable(screens, (table) => {
            addId(table);
            table.integer('seats');
          });
          await knex.schema.createTable(posters, (table) => {
            table.increments('id');
            table.string('screenId', 36);
          });

          return Screen;
        }

        it('should not take the number of another column as the id', async () => {
          const Screen = await createScreens('Position', (table) => {
            table.string('id', 36).primary().defaultTo(knex.raw('(uuid())'));
            table.specificType('position', 'int not null auto_increment unique');
          });

          const screens = [
            await Screen.query(knex).insert({ seats: 1 }),
            ...(await Screen.query(knex).insert([{ seats: 2 }, { seats: 3 }])),
          ];

          for (const { id, seats } of screens) {
            expect(id).to.equal((await knex(Screen.tableName).where({ seats }).first()).id);
          }
        });

        // MySQL shows the `AUTO_INCREMENT` id of a table as an ordinary column of the view.
        describe('through a view', () => {
          let view;

          afterEach(() => knex.raw('drop view if exists ??', [view]));

          async function createView(Screen) {
            view = `${Screen.tableName}View`;
            await knex.raw('drop view if exists ??', [view]);
            await knex.raw('create view ?? as select * from ??', [view, Screen.tableName]);
            const { posters } = Screen.relationMappings();

            return class ScreenView extends Screen {
              static tableName = view;
              static relationMappings = () => ({
                posters: { ...posters, join: { from: `${view}.id`, to: posters.join.to } },
              });
            };
          }

          it('should return the ids of the table', async () => {
            const Screen = await createScreens('Viewed', (table) => table.increments('id'));
            const ScreenView = await createView(Screen);

            const one = await ScreenView.query(knex).insert({ seats: 1 });
            const more = await ScreenView.query(knex).insert([{ seats: 2 }, { seats: 3 }]);
            const graph = await ScreenView.query(knex).insertGraph({ seats: 4, posters: [{}] });
            const merged = await ScreenView.query(knex)
              .insert({ seats: 5 })
              .onConflict('id')
              .merge();

            expect([one, ...more, graph, merged].map(({ id }) => id)).to.eql([1, 2, 3, 4, 5]);
            expect(await knex(Screen.tableName).orderBy('id').pluck('seats')).to.eql([
              1, 2, 3, 4, 5,
            ]);
            expect(graph.posters[0].screenId).to.equal(4);
          });

          it('should return the UUIDs of the table', async () => {
            const Screen = await createScreens('ViewedUuid', (table) => {
              table.string('id', 36).primary().defaultTo(knex.raw('(uuid())'));
              table.specificType('position', 'int not null auto_increment unique');
            });
            const ScreenView = await createView(Screen);

            const { id } = await ScreenView.query(knex).insert({ seats: 1 });
            expect(id).to.equal((await knex(Screen.tableName).first()).id);
          });
        });

        it('should read the column of a table once', async () => {
          const Screen = await createScreens('Number', (table) => table.increments('id'));
          const queries = [];
          const onQuery = ({ sql }) => sql.includes(Screen.tableName) && queries.push(sql);
          const ownKnex = require('knex')({ ...session.opt.knexConfig, pool: { min: 0, max: 1 } });
          ownKnex.on('query', onQuery);

          try {
            const first = await Screen.query(ownKnex).insert({ seats: 1 });
            const second = await Screen.query(ownKnex).insert({ seats: 2 });
            expect([first.id, second.id]).to.eql([1, 2]);
          } finally {
            await ownKnex.destroy();
          }

          expect(queries.map((sql) => sql.split(' ', 2).join(' '))).to.eql([
            'show full',
            'insert into',
            'insert into',
          ]);
        });

        // `returning` needs the right to select, and an insert doesn't.
        describe('for a user who may only insert', () => {
          const NONE = [undefined, undefined, undefined];
          let root;
          let writer;

          before(async () => {
            const { connection, ...config } = session.opt.knexConfig;
            const connect = (user) =>
              require('knex')({
                ...config,
                connection: { ...connection, user },
                pool: { min: 0, max: 1 },
              });
            root = connect('root');
            writer = connect('objection_writer');

            await root.raw('drop user if exists objection_writer');
            await root.raw('create user objection_writer');
          });

          after(async () => {
            await writer.destroy();
            await root.raw('drop user if exists objection_writer');
            await root.destroy();
          });

          async function createWritable(name, addId) {
            const Screen = await createScreens(name, addId);
            await root.raw('grant insert on ?? to objection_writer', [Screen.tableName]);
            return Screen;
          }

          // The ids of the models, and of their rows.
          async function insertThree(Screen, row = {}) {
            const one = await Screen.query(writer).insert({ ...row, seats: 1 });
            const more = await Screen.query(writer).insert([
              { ...row, seats: 2 },
              { ...row, seats: 3 },
            ]);
            const rows = await knex(Screen.tableName).orderBy('seats');

            expect(rows.map((it) => it.seats)).to.eql([1, 2, 3]);
            return [[one, ...more].map((it) => it.id), rows.map((it) => it.id)];
          }

          it('should insert rows with a UUID', async () => {
            const Screen = await createWritable('WriterUuid', (table) => {
              table.string('id', 36).primary().defaultTo(knex.raw('(uuid())'));
            });

            const [ids, inDatabase] = await insertThree(Screen);
            expect(ids).to.eql(inDatabase);
          });

          it('should insert rows with another default', async () => {
            const Screen = await createWritable('WriterOther', (table) => {
              table.string('id', 40).primary().defaultTo(knex.raw("(concat('s', uuid()))"));
            });

            const [ids] = await insertThree(Screen);
            expect(ids).to.eql(NONE);
          });

          it('should insert rows with a composite id', async () => {
            const Screen = await createWritable('WriterRoom', (table) => {
              table.integer('room').notNullable();
              table.string('id', 36).notNullable().defaultTo(knex.raw('(uuid())'));
              table.primary(['room', 'id']);
            });

            class RoomScreen extends Screen {
              static idColumn = ['room', 'id'];
            }

            const [ids, inDatabase] = await insertThree(RoomScreen, { room: 5 });
            expect(ids).to.eql(inDatabase);

            const graph = await RoomScreen.query(writer).insertGraph([
              { room: 6, seats: 4 },
              { room: 6, seats: 5 },
            ]);
            const rows = await knex(Screen.tableName).where('room', 6).orderBy('seats');
            expect(graph.map((it) => it.id)).to.eql(rows.map((it) => it.id));
          });

          it('should insert a batch with onConflict().ignore()', async () => {
            const Screen = await createWritable('WriterIgnore', (table) => {
              table.increments('id');
              table.integer('number').unique();
            });

            for (const seats of [1, 2]) {
              await Screen.query(writer)
                .insert([
                  { number: 1, seats },
                  { number: seats + 1, seats },
                ])
                .onConflict('number')
                .ignore();
            }

            const rows = await knex(Screen.tableName).orderBy('number');
            expect(rows.map((it) => [it.number, it.seats])).to.eql([
              [1, 1],
              [2, 1],
              [3, 2],
            ]);
          });

          it('should insert a row with a UUID and onConflict().ignore()', async () => {
            const Screen = await createWritable('WriterIgnoreUuid', (table) => {
              table.string('id', 36).primary().defaultTo(knex.raw('(uuid())'));
              table.integer('number').unique();
            });

            for (const seats of [1, 2]) {
              const query = Screen.query(writer).insert({ number: 1, seats });
              expect((await query.onConflict('number').ignore()).id).to.equal(undefined);
            }

            const rows = await knex(Screen.tableName);
            expect(rows.map((it) => [it.number, it.seats])).to.eql([[1, 1]]);
          });
        });

        it('should give a composite id its UUID', async () => {
          const Screen = await createScreens('Room', (table) => {
            table.integer('room').notNullable();
            table.string('id', 36).notNullable().defaultTo(knex.raw('(uuid())'));
            table.primary(['room', 'id']);
          });

          class RoomScreen extends Screen {
            static idColumn = ['room', 'id'];
          }

          const screen = await RoomScreen.query(knex).insertAndFetch({ room: 5, seats: 1 });
          expect({ ...screen, id: isUuid(screen.id) }).to.eql({
            room: 5,
            id: true,
            seats: 1,
          });
        });

        it('should not relate a row to an id that the database does not return', async () => {
          const Screen = await createScreens('Trigger', (table) => {
            table.string('id', 36).primary().defaultTo('none');
            table.string('parentId', 36);
          });
          const Poster = Screen.getRelation('posters').relatedModelClass;
          await knex.raw(
            "create trigger ?? before insert on ?? for each row set new.id = concat('screen-', new.seats)",
            ['dbUuidScreenId', Screen.tableName],
          );

          const screen = await Screen.query(knex).insert({ seats: 1 });

          if (screen.id !== undefined) {
            // MariaDB with the mariadb driver returns it.
            expect(screen.id).to.equal('screen-1');
            await Screen.query(knex).insertGraph({ seats: 2, posters: [{}] });
            expect((await Poster.query(knex)).map((it) => it.screenId)).to.eql(['screen-2']);
            return;
          }

          const parent = await Screen.query(knex).findById('screen-1');

          for (const query of [
            Screen.query(knex).insertGraph({ seats: 2, posters: [{}] }),
            parent.$relatedQuery('parent', knex).insert({ seats: 3 }),
          ]) {
            expect((await errorOf(query)).message).to.contain(
              "can't relate the new row: the database didn't return its Screen.id",
            );
          }

          expect(await Poster.query(knex)).to.eql([]);
          expect((await Screen.query(knex).findById('screen-1')).parentId).to.equal(null);
        });

        it('should read the UUIDs of several rows with one query', async () => {
          const queries = [];
          const listener = ({ sql }) => queries.push(sql);
          const movies = ['a', 'b', 'c'].map((name) => ({ id: fn.uuid(), name }));
          await Studio.query(knex).insert({ id: 'warm', name: 'warm' });
          await Movie.query(knex).insert({ name: 'warm' });

          knex.on('query', listener);
          await Studio.query(knex).insertGraph({ id: 'given', name: 'a', movies });
          knex.removeListener('query', listener);

          expect(queries.filter((sql) => /^insert into `dbUuidMovies`/.test(sql)).length).to.equal(
            1,
          );
          expect(queries.filter((sql) => /^select uuid/i.test(sql)).length).to.be.lessThan(2);
          expect(await Movie.query(knex).where('studioId', 'given').resultSize()).to.equal(3);
        });

        const isMariaDb = async () =>
          /mariadb/i.test((await knex.raw('select version() as v'))[0][0].v);

        it('should give a BINARY(16) id its UUID', async function () {
          if (await isMariaDb()) {
            // It has no `uuid_to_bin()`.
            this.skip();
          }

          const Screen = await createScreens('Binary', (table) => {
            table.specificType('id', 'binary(16) primary key default (uuid_to_bin(uuid(), 1))');
            table.specificType('parentId', 'binary(16)');
          });

          const screen = await Screen.query(knex).insertGraph({ seats: 1, parent: { seats: 2 } });
          const rows = await knex(Screen.tableName).orderBy('seats');

          expect(Buffer.isBuffer(screen.id)).to.equal(true);
          expect(screen.id.equals(rows[0].id)).to.equal(true);
          expect(rows[0].parentId.equals(rows[1].id)).to.equal(true);

          const other = await Screen.query(knex).insertGraph({
            id: raw('uuid_to_bin(uuid(), 1)'),
            seats: 3,
            parent: { id: fn.uuidToBin(fn.uuid(), true), seats: 4 },
          });
          const others = await knex(Screen.tableName).where('seats', '>', 2).orderBy('seats');

          expect(other.id.equals(others[0].id)).to.equal(true);
          expect(others[0].parentId.equals(others[1].id)).to.equal(true);
        });
      });
    }
  });
};
