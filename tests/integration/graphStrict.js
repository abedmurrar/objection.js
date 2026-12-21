const expect = require('expect.js');
const { ValidationError } = require('../../');

// Strict mode, the default since 5.0, makes insertGraph() and upsertGraph()
// throw for the parts of a graph that they would otherwise skip without a word.
// `strict: false` skips them, as 4.x did.
module.exports = (session) => {
  const Model1 = session.unboundModels.Model1;

  describe('graph writes in strict mode', () => {
    beforeEach(() => {
      return session.populate([
        {
          id: 1,
          model1Prop1: 'root 1',
          model1Relation2: [{ idCol: 1, model2Prop1: 'hasMany 1' }],
        },
        { id: 2, model1Prop1: 'root 2' },
      ]);
    });

    const getModel2Ids = async () =>
      (await session.knex('model2').orderBy('id_col')).map((row) => row.id_col);

    async function expectInvalidGraph(promise, message) {
      const error = await promise.then(
        () => null,
        (err) => err,
      );

      expect(error).to.be.a(ValidationError);
      expect(error.type).to.equal('InvalidGraph');
      expect(error.message).to.contain(message);
    }

    describe('upsertGraph()', () => {
      it('should throw for a new model that noInsert turns off', async () => {
        const graph = { id: 1, model1Relation2: [{ idCol: 1 }, { model2Prop1: 'new' }] };

        await expectInvalidGraph(
          Model1.query(session.knex).upsertGraph(graph, { strict: true, noInsert: true }),
          "the model at model1Relation2.1 isn't written in strict mode: noInsert turns off its insert",
        );

        // Nothing was written, and with `strict: false` the model is skipped:
        expect(await getModel2Ids()).to.eql([1]);
        await Model1.query(session.knex).upsertGraph(graph, { noInsert: true, strict: false });
        expect(await getModel2Ids()).to.eql([1]);
      });

      it('should be strict by default', async () => {
        await expectInvalidGraph(
          Model1.query(session.knex).upsertGraph(
            { id: 1, model1Relation2: [{ idCol: 1 }, { model2Prop1: 'new' }] },
            { noInsert: true },
          ),
          "the model at model1Relation2.1 isn't written in strict mode: noInsert turns off its insert",
        );
        await expectInvalidGraph(
          Model1.query(session.knex).upsertGraph({ id: 1 }, { noDelete: ['model1Relation9'] }),
          'Model1 has no relation "model1Relation9" in "model1Relation9" of the noDelete option',
        );

        const error = await Model1.query(session.knex)
          .upsertGraph({ id: 1 }, { relat: true })
          .catch((err) => err);

        expect(error.message).to.contain(
          '"relat" is not an option of upsertGraph() in strict mode',
        );

        // `undefined` is the same as leaving the option out:
        await expectInvalidGraph(
          Model1.query(session.knex).upsertGraph(
            { id: 1, model1Relation2: [{ idCol: 1 }, { model2Prop1: 'new' }] },
            { noInsert: true, strict: undefined },
          ),
          "isn't written in strict mode",
        );
        expect(await getModel2Ids()).to.eql([1]);
      });

      it('should take the empty relation path, which names the root models', async () => {
        await Model1.query(session.knex).upsertGraph(
          { id: 9, model1Prop1: 'inserted root' },
          { insertMissing: [''] },
        );

        expect((await session.knex('Model1').where('id', 9).first()).model1Prop1).to.equal(
          'inserted root',
        );
      });

      it('should throw for a model to relate that noRelate turns off', async () => {
        await expectInvalidGraph(
          Model1.query(session.knex).upsertGraph(
            { id: 2, model1Relation3: [{ idCol: 1 }] },
            { strict: true, relate: true, noRelate: ['model1Relation3'] },
          ),
          "the model at model1Relation3.0 isn't written in strict mode: noRelate turns off its relate",
        );
      });

      it('should write a graph whose models are all written', async () => {
        await Model1.query(session.knex).upsertGraph(
          {
            id: 1,
            model1Prop1: 'changed',
            model1Relation2: [{ idCol: 1 }, { model2Prop1: 'new' }],
            model1Relation3: [{ idCol: 1 }],
          },
          { strict: true, relate: true },
        );

        expect((await session.knex('Model1').where('id', 1).first()).model1Prop1).to.equal(
          'changed',
        );
        expect(await getModel2Ids()).to.have.length(2);
      });

      it('should throw for an option that upsertGraph() does not take', async () => {
        const error = await Model1.query(session.knex)
          .upsertGraph({ id: 1 }, { strict: true, relat: true })
          .catch((err) => err);

        expect(error.message).to.contain(
          '"relat" is not an option of upsertGraph() in strict mode',
        );
      });

      it('should throw for a relation path that names no relation', async () => {
        for (const [path, message] of [
          ['model1Relation9', 'Model1 has no relation "model1Relation9" in "model1Relation9"'],
          [
            'model1Relation2.model2Relation9',
            'Model2 has no relation "model2Relation9" in "model1Relation2.model2Relation9"',
          ],
        ]) {
          await expectInvalidGraph(
            Model1.query(session.knex).upsertGraph({ id: 1 }, { strict: true, noDelete: [path] }),
            `${message} of the noDelete option`,
          );
        }

        // A path of relations that the graph doesn't give is fine:
        await Model1.query(session.knex).upsertGraph(
          { id: 1 },
          { strict: true, noDelete: ['model1Relation2.model2Relation1'] },
        );
      });

      it('should still ignore unknown options with strict: false', async () => {
        await Model1.query(session.knex).upsertGraph({ id: 1 }, { relat: true, strict: false });
      });
    });

    describe('insertGraph()', () => {
      it('should throw for an option that only upsertGraph() takes', async () => {
        const error = await Model1.query(session.knex)
          .insertGraph({ model1Prop1: 'new' }, { strict: true, unrelate: true })
          .catch((err) => err);

        expect(error.message).to.contain(
          '"unrelate" is not an option of insertGraph() in strict mode',
        );
      });

      // 5.0 throws for these without `strict` too, see insertGraph.js.
      it('should throw for new models below a related model', async () => {
        await expectInvalidGraph(
          Model1.query(session.knex).insertGraph(
            {
              model1Prop1: 'new',
              model1Relation1: { id: 2, model1Relation2: [{ model2Prop1: 'x' }] },
            },
            { strict: true, relate: true },
          ),
          "insertGraph() can't insert the new model at 'model1Relation1.model1Relation2[0]' below a related model",
        );

        expect(await getModel2Ids()).to.eql([1]);
      });

      it('should write a graph whose models are all written', async () => {
        await Model1.query(session.knex).insertGraph(
          { model1Prop1: 'new', model1Relation2: [{ model2Prop1: 'new' }] },
          { strict: true },
        );

        expect(await getModel2Ids()).to.have.length(2);
      });
    });
  });
};
