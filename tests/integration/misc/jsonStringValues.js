const expect = require('expect.js');
const { Model, snakeCaseMappers } = require('../../../');

// A JSON column that holds a string, like '123', comes back as that string. The
// Postgres drivers, mysql2 on MySQL and the mariadb driver return JSON columns
// parsed, and objection parsed the strings they returned a second time: '123'
// became the number 123, '{"a":1}' an object, and saving the model wrote the
// change back. A text column whose schema doesn't allow strings is still
// parsed, with every driver.
module.exports = (session) => {
  describe('strings in JSON columns', () => {
    const knex = session.knex;
    const values = ['123', 'true', '{"a":1}', '"quoted"', 'plain', '', { a: 1 }, [1, '2'], null];
    const meta = {
      anyOf: [{ type: 'object' }, { type: 'array' }, { type: 'string' }, { type: 'null' }],
    };

    class Post extends Model {
      static tableName = 'jsv_post';
      static jsonSchema = {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          meta,
          notes: { anyOf: [{ type: 'object' }, { type: 'null' }] },
        },
      };

      static relationMappings = () => ({
        comments: {
          relation: Model.HasManyRelation,
          modelClass: Comment,
          join: { from: 'jsv_post.id', to: 'jsv_comment.postId' },
        },
        linkedComments: {
          relation: Model.ManyToManyRelation,
          modelClass: Comment,
          join: {
            from: 'jsv_post.id',
            through: { from: 'jsv_post_comment.postId', to: 'jsv_post_comment.commentId' },
            to: 'jsv_comment.id',
          },
        },
      });
    }

    class Comment extends Model {
      static tableName = 'jsv_comment';
      static jsonSchema = {
        type: 'object',
        properties: { id: { type: 'integer' }, postId: { type: 'integer' }, meta },
      };
    }

    class SnakePost extends Model {
      static tableName = 'jsv_post';
      static columnNameMappers = snakeCaseMappers();
      static jsonSchema = {
        type: 'object',
        properties: {
          id: { type: 'integer' },
          meta,
          notes: { anyOf: [{ type: 'object' }, { type: 'null' }] },
        },
      };
    }

    before(async () => {
      await knex.schema.dropTableIfExists('jsv_post_comment');
      await knex.schema.dropTableIfExists('jsv_comment');
      await knex.schema.dropTableIfExists('jsv_post');
      await knex.schema.createTable('jsv_post', (table) => {
        table.integer('id').primary();
        table.json('meta');
        // A text column of JSON values, whose schema doesn't allow strings.
        table.text('notes');
      });
      await knex.schema.createTable('jsv_comment', (table) => {
        table.integer('id').primary();
        table.integer('postId');
        table.json('meta');
      });
      await knex.schema.createTable('jsv_post_comment', (table) => {
        table.integer('postId');
        table.integer('commentId');
      });

      for (const modelClass of [Post, Comment, SnakePost]) {
        modelClass.knex(knex);
      }

      await Post.query().insert(values.map((meta, i) => ({ id: i + 1, meta, notes: { i } })));
      await Comment.query().insert(values.map((meta, i) => ({ id: i + 1, postId: 1, meta })));
      await knex('jsv_post_comment').insert(
        [1, 2].flatMap((postId) => values.map((_, i) => ({ postId, commentId: i + 1 }))),
      );
    });

    after(async () => {
      await knex.schema.dropTableIfExists('jsv_post_comment');
      await knex.schema.dropTableIfExists('jsv_comment');
      await knex.schema.dropTableIfExists('jsv_post');
    });

    it('should read each value as it was written', async () => {
      const posts = await Post.query().orderBy('id');

      expect(posts.map((post) => post.meta)).to.eql(values);
      expect(posts.map((post) => post.notes)).to.eql(values.map((_, i) => ({ i })));
    });

    it('should read the value of one row as it was written', async () => {
      for (let i = 0; i < values.length; ++i) {
        const post = await Post.query().findById(i + 1);
        expect(post.meta).to.eql(values[i]);
      }
    });

    it('should read the values of joined rows as they were written', async () => {
      const post = await Post.query()
        .findById(1)
        .withGraphJoined('comments')
        .orderBy('comments.id');

      expect(post.meta).to.eql(values[0]);
      expect(post.comments.map((comment) => comment.meta)).to.eql(values);
    });

    it('should read the values of fetched relations as they were written', async () => {
      const post = await Post.query().findById(1).withGraphFetched('comments');
      const comments = post.comments.sort((a, b) => a.id - b.id);

      expect(comments.map((comment) => comment.meta)).to.eql(values);
    });

    // The models of a ManyToManyRelation are created from its rows without the
    // join columns, apart from the other queries.
    it('should read the values of fetched many-to-many relations as they were written', async () => {
      const posts = await Post.query().findByIds([1, 2]).withGraphFetched('linkedComments');

      expect(posts).to.have.length(2);

      for (const post of posts) {
        const comments = post.linkedComments.sort((a, b) => a.id - b.id);
        expect(comments.map((comment) => comment.meta)).to.eql(values);
      }
    });

    it('should read the values with column name mappers as they were written', async () => {
      const posts = await SnakePost.query().orderBy('id');

      expect(posts.map((post) => post.meta)).to.eql(values);
      expect(posts.map((post) => post.notes)).to.eql(values.map((_, i) => ({ i })));
    });

    // The class has JSON attributes that allow strings, and `Object` none.
    it('should return the rows of a query cast to a class that is not a model', async () => {
      const rows = await Post.query().orderBy('id').castTo(Object);

      expect(rows).to.have.length(values.length);
      expect(rows[0]).not.to.be.a(Post);
      expect(rows.map((row) => row.id)).to.eql(values.map((_, i) => i + 1));
    });

    // A transaction binds new classes, which share the lists of JSON
    // attributes of the class they're bound from.
    it('should read the values in a transaction as they were written', async () => {
      const posts = await Post.transaction((trx) => Post.query(trx).orderBy('id'));

      expect(posts.map((post) => post.meta)).to.eql(values);
      expect(posts.map((post) => post.notes)).to.eql(values.map((_, i) => ({ i })));
    });

    it('should write back the value it read unchanged', async () => {
      const post = await Post.query().findById(1);
      await post.$query().patch({ meta: post.meta });

      expect((await Post.query().findById(1)).meta).to.equal('123');
    });

    // Merging the returned row called `onAfter1()` of the many-to-many insert
    // a second time, which inserted the join row twice.
    it('should insert one join row for a row inserted through a many-to-many relation', async () => {
      const post = await Post.query().findById(3);
      const comment = await post.$relatedQuery('linkedComments').insert({ id: 50, meta: 'x' });

      expect(comment.meta).to.equal('x');
      expect(await knex('jsv_post_comment').where({ postId: 3, commentId: 50 })).to.have.length(1);

      await knex('jsv_post_comment').where('commentId', 50).delete();
      await Comment.query().deleteById(50);
    });

    if (session.isPostgres()) {
      it('should read the values that an insert returns as they were written', async () => {
        const posts = await Post.query()
          .insert(values.map((meta, i) => ({ id: 100 + i, meta })))
          .returning('*');

        expect(posts.map((post) => post.meta)).to.eql(values);
        await Post.query().where('id', '>=', 100).delete();
      });
    }
  });
};
