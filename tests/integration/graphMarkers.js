const expect = require('expect.js');
const { ValidationError } = require('../../');

// `'#delete': true` and `'#unrelate': true` on a model of an upsertGraph()
// say what happens to its row at its place, whatever the options say for the
// rest of the graph.
module.exports = (session) => {
  const Model1 = session.unboundModels.Model1;

  describe('upsertGraph() with #delete and #unrelate markers', () => {
    beforeEach(() => {
      return session.populate([
        {
          id: 1,
          model1Prop1: 'root 1',
          model1Relation1: { id: 2, model1Prop1: 'parent of 1' },
          model1Relation2: [
            { idCol: 1, model2Prop1: 'a' },
            { idCol: 2, model2Prop1: 'b' },
            { idCol: 3, model2Prop1: 'c' },
          ],
          model1Relation3: [
            { idCol: 4, model2Prop1: 'd' },
            { idCol: 5, model2Prop1: 'e' },
          ],
        },
        {
          id: 3,
          model1Prop1: 'root 3',
          model1Relation2: [{ idCol: 6, model2Prop1: 'f' }],
        },
      ]);
    });

    const upsertGraph = (graph, options) => Model1.query(session.knex).upsertGraph(graph, options);

    // The owners of the model2 rows by their ids, with null for no owner.
    const getOwners = async () => {
      const rows = await session.knex('model2').orderBy('id_col');
      return Object.fromEntries(rows.map((row) => [row.id_col, row.model1_id]));
    };

    const getJoinedIds = async (model1Id) =>
      (await session.knex('Model1Model2').where('model1Id', model1Id).orderBy('model2Id')).map(
        (row) => row.model2Id,
      );

    const getModel1 = (id) => session.knex('Model1').where('id', id).first();

    async function expectInvalidGraph(promise, message) {
      const error = await promise.then(
        () => null,
        (err) => err,
      );

      expect(error).to.be.a(ValidationError);
      expect(error.type).to.equal('InvalidGraph');
      expect(error.message).to.contain(message);
    }

    describe('has-many relations', () => {
      it('should delete and unrelate the marked rows when the options do neither', async () => {
        const result = await upsertGraph(
          {
            id: 1,
            model1Relation2: [
              { idCol: 1, '#delete': true },
              { idCol: 2, '#unrelate': true },
              { idCol: 3 },
            ],
          },
          { noDelete: true, noUnrelate: true },
        );

        expect(await getOwners()).to.eql({ 2: null, 3: 1, 4: null, 5: null, 6: 3 });
        // The marked models leave the result, as their rows left the relation:
        expect(result.model1Relation2.map((model) => model.idCol)).to.eql([3]);
      });

      it('should delete a marked row when the options unrelate', async () => {
        await upsertGraph(
          { id: 1, model1Relation2: [{ idCol: 1, '#delete': true }, { idCol: 2 }, { idCol: 3 }] },
          { unrelate: true },
        );

        expect(await getOwners()).to.eql({ 2: 1, 3: 1, 4: null, 5: null, 6: 3 });
      });

      it('should leave the rows that the graph leaves out to the options', async () => {
        await upsertGraph({ id: 1, model1Relation2: [{ idCol: 1, '#unrelate': true }] });

        // Rows 2 and 3 are left out, so they're deleted, the default.
        expect(await getOwners()).to.eql({ 1: null, 4: null, 5: null, 6: 3 });
      });

      it('should do nothing for a marked row that is not related at its place', async () => {
        // Row 1 belongs to model 1, not 3: a marker never deletes a row that its
        // relation doesn't hold, whatever its id.
        await upsertGraph(
          { id: 3, model1Relation2: [{ idCol: 6 }, { idCol: 1, '#delete': true }] },
          { noDelete: true },
        );

        expect(await getOwners()).to.eql({ 1: 1, 2: 1, 3: 1, 4: null, 5: null, 6: 3 });

        // In strict mode too, and again, like a retry:
        await upsertGraph(
          { id: 1, model1Relation2: [{ idCol: 1, '#delete': true }, { idCol: 2 }, { idCol: 3 }] },
          { strict: true },
        );
        await upsertGraph(
          { id: 1, model1Relation2: [{ idCol: 1, '#delete': true }, { idCol: 2 }, { idCol: 3 }] },
          { strict: true },
        );

        expect(await getOwners()).to.eql({ 2: 1, 3: 1, 4: null, 5: null, 6: 3 });
      });

      it('should write a model marked false like any other, without the marker', async () => {
        await upsertGraph(
          {
            id: 1,
            model1Relation2: [
              { idCol: 1, model2Prop1: 'changed', '#delete': false, '#unrelate': false },
            ],
          },
          { noDelete: true },
        );

        const row = await session.knex('model2').where('id_col', 1).first();
        expect(row.model2_prop1).to.equal('changed');
        expect(await getOwners()).to.eql({ 1: 1, 2: 1, 3: 1, 4: null, 5: null, 6: 3 });
      });

      it('should unrelate a marked row that another place relates to another owner', async () => {
        await upsertGraph(
          [
            {
              id: 1,
              model1Relation2: [{ idCol: 1, '#unrelate': true }, { idCol: 2 }, { idCol: 3 }],
            },
            { id: 3, model1Relation2: [{ idCol: 6 }, { idCol: 1 }] },
          ],
          { relate: true },
        );

        expect(await getOwners()).to.eql({ 1: 3, 2: 1, 3: 1, 4: null, 5: null, 6: 3 });
      });

      it('should delete the marked rows below a related model', async () => {
        // The branch below the related model 1 is written by a nested
        // upsertGraph(), which reads the markers.
        await upsertGraph(
          {
            id: 3,
            model1Relation1: {
              id: 1,
              model1Relation2: [{ idCol: 1, '#delete': true }, { idCol: 2 }, { idCol: 3 }],
            },
          },
          { relate: true, noDelete: true },
        );

        expect((await getModel1(3)).model1Id).to.equal(1);
        expect(await getOwners()).to.eql({ 2: 1, 3: 1, 4: null, 5: null, 6: 3 });
      });
    });

    describe('many-to-many relations', () => {
      it('should delete and unrelate the marked rows', async () => {
        await upsertGraph(
          {
            id: 1,
            model1Relation3: [
              { idCol: 4, '#unrelate': true },
              { idCol: 5, '#delete': true },
            ],
          },
          { noDelete: true, noUnrelate: true },
        );

        expect(await getJoinedIds(1)).to.eql([]);
        expect(await getOwners()).to.eql({ 1: 1, 2: 1, 3: 1, 4: null, 6: 3 });
      });
    });

    describe('belongs-to-one relations', () => {
      it('should unrelate a marked row', async () => {
        const result = await upsertGraph(
          { id: 1, model1Relation1: { id: 2, '#unrelate': true } },
          { noDelete: true, noUnrelate: true },
        );

        expect((await getModel1(1)).model1Id).to.equal(null);
        expect(await getModel1(2)).to.be.ok();
        expect(result.model1Relation1).to.equal(null);
      });

      it('should delete a marked row', async () => {
        await upsertGraph(
          { id: 1, model1Relation1: { id: 2, '#delete': true } },
          { noDelete: true, unrelate: true },
        );

        expect((await getModel1(1)).model1Id).to.equal(null);
        expect(await getModel1(2)).to.equal(undefined);
      });
    });

    describe('invalid graphs', () => {
      it('should throw for a marked root model', async () => {
        await expectInvalidGraph(
          upsertGraph([{ id: 1 }, { id: 3, '#delete': true }]),
          "the model at the root is marked #delete: upsertGraph() doesn't delete root models",
        );
      });

      it('should throw for a model marked both ways', async () => {
        await expectInvalidGraph(
          upsertGraph({
            id: 1,
            model1Relation2: [{ idCol: 1, '#delete': true, '#unrelate': true }],
          }),
          'the model at model1Relation2.0 is marked both #delete and #unrelate',
        );
      });

      it('should throw for a row marked both ways in two places', async () => {
        await expectInvalidGraph(
          upsertGraph({
            id: 1,
            model1Relation2: [
              { idCol: 1, '#delete': true },
              { idCol: 1, '#unrelate': true },
            ],
          }),
          'the model at model1Relation2.1 is marked #unrelate, and the model at model1Relation2.0 marks the same row #delete',
        );
      });

      it('should throw for a marker that is not a boolean', async () => {
        await expectInvalidGraph(
          upsertGraph({ id: 1, model1Relation2: [{ idCol: 1, '#delete': 'yes' }] }),
          '#delete of the model at model1Relation2.0 must be true or false',
        );
      });

      it('should throw for a marked model without an id', async () => {
        await expectInvalidGraph(
          upsertGraph({ id: 1, model1Relation2: [{ model2Prop1: 'x', '#unrelate': true }] }),
          'the model at model1Relation2.0 is marked #unrelate: a marked model needs its id',
        );
      });

      it('should throw for a marked model with an #id', async () => {
        await expectInvalidGraph(
          upsertGraph({ id: 1, model1Relation2: [{ idCol: 1, '#id': 'a', '#delete': true }] }),
          'a marked model can have no #id, #ref or #dbRef',
        );
      });

      it('should throw for a row marked in one place and kept in the same place', async () => {
        await expectInvalidGraph(
          upsertGraph({
            id: 1,
            model1Relation2: [{ idCol: 1, '#delete': true }, { idCol: 1 }, { idCol: 2 }],
          }),
          'the model at model1Relation2.0 is marked #delete, but the graph keeps its row at model1Relation2.1',
        );
      });

      it('should throw for a row marked #delete that another place keeps', async () => {
        await expectInvalidGraph(
          upsertGraph(
            [
              {
                id: 1,
                model1Relation2: [{ idCol: 1, '#delete': true }, { idCol: 2 }, { idCol: 3 }],
              },
              { id: 3, model1Relation2: [{ idCol: 6 }, { idCol: 1 }] },
            ],
            { relate: true },
          ),
          'the model at model1Relation2.0 is marked #delete, but the graph keeps its row at model1Relation2.1',
        );

        // Nothing was written:
        expect(await getOwners()).to.eql({ 1: 1, 2: 1, 3: 1, 4: null, 5: null, 6: 3 });
      });

      it('should throw in insertGraph()', async () => {
        await expectInvalidGraph(
          Model1.query(session.knex).insertGraph({
            model1Prop1: 'new',
            model1Relation2: [{ idCol: 1, '#unrelate': true }],
          }),
          'is marked #unrelate: insertGraph() only inserts and relates',
        );
      });
    });
  });
};
