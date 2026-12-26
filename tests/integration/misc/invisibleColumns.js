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
  });
};
