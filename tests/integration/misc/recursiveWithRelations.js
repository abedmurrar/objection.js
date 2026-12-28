const { expect } = require('chai');
const { Model } = require('../../../');

module.exports = (session) => {
  describe('relations inside a recursive relation', () => {
    let Comment;

    // Comment 1 has the replies 2 and 4, and 2 has the reply 3.
    const thread = {
      text: 'a',
      author: { name: 'Ann' },
      replies: [
        {
          text: 'b',
          author: { name: 'Ben' },
          replies: [{ text: 'c', author: { name: 'Cleo' } }],
        },
        { text: 'd', author: { name: 'Dan' } },
      ],
    };

    const dropTables = async () => {
      await session.knex.schema.dropTableIfExists('threadComments');
      await session.knex.schema.dropTableIfExists('threadAuthors');
    };

    before(async () => {
      await dropTables();
      await session.knex.schema.createTable('threadAuthors', (table) => {
        table.increments('id');
        table.string('name');
      });
      await session.knex.schema.createTable('threadComments', (table) => {
        table.increments('id');
        table.string('text');
        table.integer('parentId');
        table.integer('authorId');
      });

      class Author extends Model {
        static tableName = 'threadAuthors';

        static relationMappings = () => ({
          comments: {
            relation: Model.HasManyRelation,
            modelClass: Comment,
            join: { from: 'threadAuthors.id', to: 'threadComments.authorId' },
          },
        });
      }

      Comment = class Comment extends Model {
        static tableName = 'threadComments';

        static modifiers = {
          byText: (query) => query.orderBy('text'),
        };

        static relationMappings = () => ({
          author: {
            relation: Model.BelongsToOneRelation,
            modelClass: Author,
            join: { from: 'threadComments.authorId', to: 'threadAuthors.id' },
          },
          replies: {
            relation: Model.HasManyRelation,
            modelClass: Comment,
            join: { from: 'threadComments.id', to: 'threadComments.parentId' },
          },
        });
      };

      Author.knex(session.knex);
      Comment.knex(session.knex);
    });

    beforeEach(async () => {
      await Comment.query().delete();
      await Comment.query().allowGraph('[author, replies.^.author]').insertGraph(thread);
    });

    after(dropTables);

    const roots = () => Comment.query().whereNull('threadComments.parentId');

    // `b(Ben)[c(Cleo)]` for the reply `b` of Ben with the reply `c` of Cleo.
    const format = (comments) =>
      comments
        .map(({ text, author, replies }) => {
          const name = author === undefined ? '' : `(${author.name})`;
          return `${text}${name}${replies?.length > 0 ? `[${format(replies)}]` : ''}`;
        })
        .sort()
        .join(' ');

    it('should be fetched on each level', async () => {
      for (const expr of ['replies.^.author', { replies: { $recursive: true, author: true } }]) {
        expect(format(await roots().withGraphFetched(expr))).to.equal('a[b(Ben)[c(Cleo)] d(Dan)]');
      }
    });

    it('should be fetched and joined up to the depth', async () => {
      for (const [expr, expected] of [
        ['replies.^1.author', 'a[b(Ben) d(Dan)]'],
        ['[author, replies(byText).^2.author]', 'a(Ann)[b(Ben)[c(Cleo)] d(Dan)]'],
        ['replies.^3.author', 'a[b(Ben)[c(Cleo)] d(Dan)]'],
      ]) {
        expect(format(await roots().withGraphFetched(expr))).to.equal(expected);
        expect(format(await roots().withGraphJoined(expr))).to.equal(expected);
      }
    });

    it('should be modified on each level by modifyGraph()', async () => {
      const comments = await roots()
        .withGraphFetched('replies.^.author')
        .modifyGraph('replies.author', (query) => query.select('name'));

      expect(comments[0].replies.find((it) => it.text === 'b').toJSON()).to.containSubset({
        author: { name: 'Ben' },
        replies: [{ text: 'c', author: { name: 'Cleo' } }],
      });
      expect(JSON.stringify(comments)).not.to.match(/"author":\{[^}]*"id"/);
    });

    it('should only be on the levels of their expression when two are merged', async () => {
      const comments = await roots()
        .withGraphFetched('replies.^')
        .withGraphFetched('replies.author');

      expect(format(comments)).to.equal('a[b(Ben)[c] d(Dan)]');
    });

    it('should be allowed on the levels that allowGraph() has them on', async () => {
      const load = (allowed, expr) => roots().allowGraph(allowed).withGraphFetched(expr);

      expect(format(await load('replies.^.author', 'replies.[author, replies.author]'))).to.equal(
        'a[b(Ben)[c(Cleo)] d(Dan)]',
      );

      for (const [allowed, expr] of [
        ['replies.^', 'replies.^.author'],
        ['replies.^', { replies: { $recursive: true, author: true } }],
        ['replies.^', 'replies.author'],
        ['replies.^.author', 'author'],
        ['replies.^.author', 'replies.^.author.comments'],
        ['replies.^1.author', 'replies.^2.author'],
      ]) {
        const error = await load(allowed, expr).then(
          () => null,
          (err) => err,
        );
        expect(error?.type, `${allowed} and ${JSON.stringify(expr)}`).to.equal('UnallowedRelation');
      }

      const error = await roots()
        .allowGraph('replies.^')
        .allowGraph('replies.author')
        .withGraphFetched('replies.^.author')
        .then(
          () => null,
          (err) => err,
        );
      expect(error?.type).to.equal('UnallowedRelation');
    });
  });
};
