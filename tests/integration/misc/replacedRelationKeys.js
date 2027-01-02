const expect = require('expect.js');
const { Model, raw } = require('../../../');

module.exports = (session) => {
  describe('relations of rows whose keys a joined column replaces', () => {
    const knex = session.knex;
    const TABLES = ['rk_tags', 'rk_comments', 'rk_posts', 'rk_users'];
    // It refuses rows with two columns of one name.
    const refusesSameNames = knex.client.config.client === 'mariadb';
    let User, Post, Comment;

    before(async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }

      await knex.schema.createTable('rk_users', (table) => {
        table.integer('id').primary();
        table.integer('postId');
      });
      await knex.schema.createTable('rk_posts', (table) => {
        table.integer('id').primary();
        table.string('title');
        table.integer('userId');
      });
      await knex.schema.createTable('rk_comments', (table) => {
        table.integer('id').primary();
        table.string('text');
        table.integer('postId');
        table.integer('userId');
      });
      await knex.schema.createTable('rk_tags', (table) => {
        table.integer('postId');
        table.integer('commentId');
      });

      // Each post is of the user with the id of the other post.
      await knex('rk_users').insert([
        { id: 1, postId: 1 },
        { id: 2, postId: 2 },
      ]);
      await knex('rk_posts').insert([
        { id: 1, title: 'p1', userId: 2 },
        { id: 2, title: 'p2', userId: 1 },
      ]);
      await knex('rk_comments').insert([
        { id: 11, text: 'of p1', postId: 1, userId: 2 },
        { id: 12, text: 'of p2', postId: 2, userId: 1 },
      ]);
      await knex('rk_tags').insert([
        { postId: 1, commentId: 11 },
        { postId: 2, commentId: 12 },
      ]);

      User = class User extends Model {
        static tableName = 'rk_users';
        static relationMappings = () => ({
          posts: {
            relation: Model.HasManyRelation,
            modelClass: Post,
            join: { from: 'rk_users.id', to: 'rk_posts.userId' },
          },
        });
      };

      Comment = class Comment extends Model {
        static tableName = 'rk_comments';
        static relationMappings = () => ({
          user: {
            relation: Model.BelongsToOneRelation,
            modelClass: User,
            join: { from: 'rk_comments.userId', to: 'rk_users.id' },
          },
        });
      };

      Post = class Post extends Model {
        static tableName = 'rk_posts';
        static relationMappings = () => ({
          user: {
            relation: Model.BelongsToOneRelation,
            modelClass: User,
            join: { from: 'rk_posts.userId', to: 'rk_users.id' },
          },
          comments: {
            relation: Model.HasManyRelation,
            modelClass: Comment,
            join: { from: 'rk_posts.id', to: 'rk_comments.postId' },
          },
          tagged: {
            relation: Model.ManyToManyRelation,
            modelClass: Comment,
            join: {
              from: 'rk_posts.id',
              through: { from: 'rk_tags.postId', to: 'rk_tags.commentId' },
              to: 'rk_comments.id',
            },
          },
        });
      };
    });

    after(async () => {
      for (const table of TABLES) {
        await knex.schema.dropTableIfExists(table);
      }
    });

    const textsOf = (posts, relation) =>
      posts.map((post) => [post.title, post.id, post[relation].map((it) => it.text)]);

    function expectNoAliases(rows) {
      expect(JSON.stringify(rows)).to.not.contain('objectiontmp');
    }

    for (const relation of ['comments', 'tagged']) {
      for (const [what, selects] of Object.entries({
        'its id': ['rk_posts.*', 'user.id'],
        'all its columns': ['rk_posts.*', 'user.*'],
        'its id without the own id': ['rk_posts.title', 'user.id'],
      })) {
        if (refusesSameNames && what !== 'its id without the own id') {
          continue;
        }

        for (const rowClass of ['the model', 'Object', 'another model']) {
          it(`should load ${relation} when the select has ${what} of a joined table, as ${rowClass}`, async () => {
            const query = Post.query(knex)
              .joinRelated('user')
              .select(selects)
              .orderBy('rk_posts.id')
              .withGraphFetched(relation);

            if (rowClass !== 'the model') {
              query.castTo(rowClass === 'Object' ? Object : class Row extends Model {});
            }

            const posts = await query;

            expect(textsOf(posts, relation)).to.eql([
              ['p1', 2, ['of p1']],
              ['p2', 1, ['of p2']],
            ]);
            expectNoAliases(posts);
          });
        }
      }
    }

    it('should load the relations of a related row whose id is replaced', async () => {
      const users = await User.query(knex)
        .orderBy('id')
        .withGraphFetched('posts.comments')
        .modifyGraph('posts', (query) =>
          query.joinRelated('user').select('rk_posts.title', 'rk_posts.userId', 'user.id'),
        );

      expect(users.map((user) => textsOf(user.posts, 'comments'))).to.eql([
        [['p2', 1, ['of p2']]],
        [['p1', 2, ['of p1']]],
      ]);
      expectNoAliases(users);
    });

    it('should find the owner of a related row whose foreign key is replaced', async () => {
      const posts = await Post.query(knex)
        .orderBy('id')
        .withGraphFetched('comments')
        .modifyGraph('comments', (query) =>
          query.joinRelated('user').select('rk_comments.text', 'user.postId'),
        );

      expect(posts.map((post) => post.comments.map((it) => [it.text, it.postId]))).to.eql([
        [['of p1', 2]],
        [['of p2', 1]],
      ]);
      expectNoAliases(posts);
    });

    const subquery = () => Post.query().where('id', '>', 0).as('rk_posts');
    const union = () =>
      Post.query().where('id', 1).unionAll(Post.query().where('id', 2)).as('rk_posts');

    for (const [what, table] of Object.entries({
      'a subquery': subquery,
      'a union': union,
      'raw SQL': () => raw('(select * from ??)', 'rk_posts').as('rk_posts'),
      'a knex query': () => knex('rk_posts').as('rk_posts'),
    })) {
      it(`should keep the own columns of ${what} in from() with a join`, async function () {
        if (refusesSameNames) {
          this.skip();
        }

        const query = () => Post.query(knex).from(table()).joinRelated('user');
        const sorted = () => query().orderBy('rk_posts.id').withGraphFetched('comments');
        const wanted = [
          ['p1', 1, ['of p1']],
          ['p2', 2, ['of p2']],
        ];

        const posts = await sorted();
        expect(textsOf(posts, 'comments')).to.eql(wanted);
        // The other columns of the joined table are still there.
        expect(posts.map((post) => [post.userId, post.postId])).to.eql([
          [2, 2],
          [1, 1],
        ]);

        const page = await sorted().page(0, 1);
        expect(textsOf(page.results, 'comments')).to.eql(wanted.slice(0, 1));
        expect(page.total).to.be(2);
        expect(textsOf([await sorted().first()], 'comments')).to.eql(wanted.slice(0, 1));
      });
    }

    it('should not repeat the columns of a subquery with a join', async () => {
      const query = () =>
        Post.query(knex).from(subquery()).join('rk_tags', 'rk_tags.postId', 'rk_posts.id');

      // A repeated column would be ambiguous, or fail in the derived table.
      const posts = await Post.query(knex).from(query().as('rk_posts')).orderBy('title');
      expect(posts.map((post) => post.title)).to.eql(['p1', 'p2']);

      const users = await User.query(knex).whereExists(
        query().whereColumn('userId', 'rk_users.id'),
      );
      expect(users).to.have.length(2);

      const both = await query().where('rk_posts.id', 1).unionAll(query().where('rk_posts.id', 2));
      expect(both.map((post) => post.title).sort()).to.eql(['p1', 'p2']);
    });

    it('should not select anything more without a replaced key', async () => {
      const sql = [];
      const onQuery = (query) => sql.push(query.sql);
      knex.on('query', onQuery);

      try {
        await Post.query(knex)
          .joinRelated('user')
          .select('rk_posts.*', 'user.id as ownerKey')
          .withGraphFetched('comments');
      } finally {
        knex.removeListener('query', onQuery);
      }

      expect(sql).to.have.length(2);
      expect(sql.join()).to.not.contain('objectiontmp');
    });
  });
};
