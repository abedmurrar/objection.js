const expect = require('expect.js');
const Knex = require('knex');
const { Model, knexSnakeCaseMappers } = require('../../../');

// MySQL 8.0.23+ and MariaDB 10.3+ have INVISIBLE columns, which `select *`
// leaves out, like a password hash. `withGraphJoined()` lists the columns of
// each table from the table metadata, which knex's `columnInfo()` gives with
// the invisible ones, so a joined graph returned them.
module.exports = (session) => {
  if (!session.isMySql()) {
    return;
  }

  describe('INVISIBLE columns on MySQL and MariaDB', () => {
    const knex = session.knex;

    class Token extends Model {
      static tableName = 'inv_token';
    }

    class User extends Model {
      static tableName = 'inv_user';

      static relationMappings = {
        tokens: {
          relation: Model.HasManyRelation,
          modelClass: Token,
          join: { from: 'inv_user.id', to: 'inv_token.userId' },
        },
      };
    }

    before(async () => {
      await knex.schema.dropTableIfExists('inv_token');
      await knex.schema.dropTableIfExists('inv_user');
      await knex.raw(
        'create table inv_user (id int primary key, name varchar(50), passwordHash varchar(100) invisible, last_login varchar(20) invisible)',
      );
      await knex.raw(
        'create table inv_token (id int primary key, userId int, secret varchar(50) invisible, label varchar(20))',
      );
      await knex.raw(
        "insert into inv_user (id, name, passwordHash, last_login) values (1, 'Ada', 'h1', 'today')",
      );
      await knex.raw(
        "insert into inv_token (id, userId, secret, label) values (1, 1, 's1', 'cli')",
      );
    });

    after(async () => {
      await knex.schema.dropTableIfExists('inv_token');
      await knex.schema.dropTableIfExists('inv_user');
    });

    it('should leave them out of a joined graph, like select * does', async () => {
      const BoundUser = User.bindKnex(knex);
      const joined = await BoundUser.query().findById(1).withGraphJoined('tokens');
      const fetched = await BoundUser.query().findById(1).withGraphFetched('tokens');

      expect(joined.toJSON()).to.eql({
        id: 1,
        name: 'Ada',
        tokens: [{ id: 1, userId: 1, label: 'cli' }],
      });
      expect(joined.toJSON()).to.eql(fetched.toJSON());
    });

    it('should leave them out in a transaction', async () => {
      // A class of its own, so that the table metadata is read in the
      // transaction.
      class TrxUser extends User {}

      await knex.transaction(async (trx) => {
        const joined = await TrxUser.query(trx).findById(1).withGraphJoined('tokens');
        expect(Object.keys(joined)).to.not.contain('passwordHash');
        expect(Object.keys(joined.tokens[0])).to.not.contain('secret');
      });
    });

    it('should still read them when they are selected', async () => {
      const user = await User.query(knex).findById(1).select('id', 'passwordHash');
      expect(user.passwordHash).to.equal('h1');
    });

    it('should compare the names of knexSnakeCaseMappers() by their names in the database', async () => {
      const snakeKnex = Knex({ ...session.knex.client.config, ...knexSnakeCaseMappers() });

      try {
        await knex.schema.dropTableIfExists('inv_snake');
        await knex.raw(
          'create table inv_snake (id int primary key, user_name varchar(50), password_hash varchar(100) invisible)',
        );
        await knex.raw(
          "insert into inv_snake (id, user_name, password_hash) values (1, 'Ada', 'h1')",
        );

        class SnakeUser extends Model {
          static tableName = 'invSnake';
        }

        // `columnInfo()` names the column `passwordHash`, which is
        // `password_hash` in the database.
        expect(Object.keys(await SnakeUser.query(snakeKnex).columnInfo()).sort()).to.eql([
          'id',
          'passwordHash',
          'userName',
        ]);

        const joined = await SnakeUser.query(snakeKnex).findById(1).withGraphJoined('[]');
        expect(joined.toJSON()).to.eql({ id: 1, userName: 'Ada' });
      } finally {
        await snakeKnex.destroy();
        await knex.schema.dropTableIfExists('inv_snake');
      }
    });

    // MySQL 8.0.30+ adds this key to a table without a primary key, with
    // `sql_generate_invisible_primary_key`. The tables here have it in both
    // databases, as a table with the same column is the same.
    describe('the primary key that MySQL generates', () => {
      const generated = 'my_row_id bigint unsigned not null auto_increment invisible primary key, ';
      const tables = ['inv_link', 'inv_note', 'inv_movie'];
      let Movie;
      let Note;

      beforeEach(async () => {
        Note = class extends Model {
          static tableName = 'inv_note';
          static idColumn = 'my_row_id';
        }.bindKnex(knex);
        Movie = class InvMovie extends Model {
          static tableName = 'inv_movie';
          static relationMappings = () => ({
            sequels: {
              relation: Model.ManyToManyRelation,
              modelClass: InvMovie,
              join: {
                from: 'inv_movie.id',
                through: { from: 'inv_link.fromId', to: 'inv_link.toId', extra: ['place'] },
                to: 'inv_movie.id',
              },
            },
            notes: {
              relation: Model.HasManyRelation,
              modelClass: class extends Note {
                static idColumn = null;
              },
              join: { from: 'inv_movie.id', to: 'inv_note.movieId' },
            },
          });
        }.bindKnex(knex);
      });

      afterEach(async () => {
        for (const table of tables) {
          await knex.schema.dropTableIfExists(table);
        }
      });

      async function createTables(key) {
        for (const table of tables) {
          await knex.schema.dropTableIfExists(table);
        }

        await knex.raw(
          'create table inv_movie (id int auto_increment primary key, name varchar(50))',
        );
        await knex.raw(`create table inv_link (${key}fromId int, toId int, place int)`);
        await knex.raw(`create table inv_note (${key}movieId int, text varchar(50))`);
      }

      // The results of the queries of a graph, in order.
      async function runGraph() {
        const results = [];
        const keep = async (query) => results.push(JSON.parse(JSON.stringify(await query)));

        await keep(
          Movie.query().insertGraph({
            name: 'a',
            sequels: [
              { name: 'b', place: 1 },
              { name: 'c', place: 2 },
            ],
            notes: [{ text: 'n1' }, { text: 'n2' }],
          }),
        );
        await keep(Movie.relatedQuery('sequels').for(1).relate(1));
        await keep(Movie.query().findById(1).withGraphFetched('[sequels, notes]'));
        await keep(Movie.query().findById(1).withGraphJoined('sequels').orderBy('sequels.id'));
        await keep(Movie.relatedQuery('sequels').for(1).patch({ place: 3 }).where('name', 'b'));
        await keep(Movie.relatedQuery('sequels').for(1).unrelate().where('inv_movie.id', 1));
        await keep(Movie.query().upsertGraph({ id: 1, sequels: [{ id: 2, place: 4 }, { id: 3 }] }));
        await keep(knex('inv_link').orderBy('toId'));

        return results;
      }

      it('should give the same results as a table without a key', async () => {
        await createTables('');
        const without = await runGraph();
        await createTables(generated);
        const withKey = await runGraph();

        expect(withKey).to.eql(without);
        expect(JSON.stringify(withKey)).to.not.contain('my_row_id');
        expect(withKey.at(-1)).to.eql([
          { fromId: 1, toId: 2, place: 4 },
          { fromId: 1, toId: 3, place: 2 },
        ]);
      });

      it('should be an id when it is selected or visible', async () => {
        await createTables(generated);
        const inserted = await Note.query().insert({ movieId: 1, text: 'n' });
        expect(inserted.my_row_id).to.equal(1);

        const found = await Note.query().findById(1);
        expect(found.toJSON()).to.eql({ movieId: 1, text: 'n' });

        let error = null;
        try {
          await found.$query().patch({ text: 'x' });
        } catch (err) {
          error = err;
        }
        expect(error).to.be.an(Error);
        expect(error.message).to.contain('identifier columns [my_row_id]');

        const selected = await Note.query().select('*', 'my_row_id').findById(1);
        expect(await selected.$query().patch({ text: 'x' })).to.equal(1);

        await knex.raw(
          session.isMariaDb()
            ? 'alter table inv_note modify my_row_id bigint unsigned not null auto_increment'
            : 'alter table inv_note alter column my_row_id set visible',
        );
        const visible = await Note.query().findById(1);
        expect(visible.toJSON()).to.eql({ my_row_id: 1, movieId: 1, text: 'x' });
        expect(await visible.$query().patch({ text: 'y' })).to.equal(1);
      });
    });
  });
};
