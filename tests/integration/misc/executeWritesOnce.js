const { expect } = require('chai');

module.exports = (session) => {
  describe('executing an *AndFetch() query twice (#520)', () => {
    const Model1 = session.models.Model1;

    beforeEach(() => {
      return session.populate([{ id: 1, model1Prop1: 'hello 1' }]);
    });

    async function rejection(promise) {
      try {
        await promise;
      } catch (err) {
        return err;
      }
      throw new Error('should have thrown');
    }

    it('should write the patch again for patchAndFetchById()', async () => {
      const query = Model1.query().patchAndFetchById(1, { model1Prop2: 2 });
      expect(await query).to.containSubset({ model1Prop1: 'hello 1', model1Prop2: 2 });

      // Not the row that the first run fetched.
      await Model1.query().patch({ model1Prop1: 'changed', model1Prop2: 3 }).findById(1);
      expect(await query).to.containSubset({ model1Prop1: 'changed', model1Prop2: 2 });
      expect(await Model1.query().findById(1)).to.containSubset({
        model1Prop1: 'changed',
        model1Prop2: 2,
      });
    });

    it('should write the patch again for $query().patchAndFetch()', async () => {
      const model = await Model1.query().findById(1);
      const query = model.$query().patchAndFetch({ model1Prop2: 2 });
      await query;

      await Model1.query().patch({ model1Prop1: 'changed', model1Prop2: 3 }).findById(1);
      await query;
      expect(model).to.containSubset({ model1Prop1: 'changed', model1Prop2: 2 });
    });

    it('should throw for a patch that is a model', async () => {
      const patch = Model1.fromJson({ model1Prop2: 2 }, { patch: true });
      const query = Model1.query().patchAndFetchById(1, patch);
      await query;
      await Model1.query().patch({ model1Prop1: 'changed' }).findById(1);
      // A second run would write back the row that the first one fetched.
      const err = await rejection(query);
      expect(err.message).to.equal(
        'Unable to execute patchAndFetch() twice, as the fetched row was merged into ' +
          'its patch. Create a new query for each run.',
      );
      expect(await Model1.query().findById(1)).to.containSubset({ model1Prop1: 'changed' });
    });

    it('should run again after a run that failed before the fetch', async () => {
      let shouldFail = true;
      const query = Model1.query()
        .runBefore(() => {
          if (shouldFail) {
            throw new Error('deadlock');
          }
        })
        .patchAndFetchById(1, { model1Prop2: 2 });

      expect((await rejection(query)).message).to.equal('deadlock');
      shouldFail = false;
      expect(await query).to.containSubset({ id: 1, model1Prop1: 'hello 1', model1Prop2: 2 });
    });

    it('should run patch(), delete() and finds again', async () => {
      const patch = Model1.query().patch({ model1Prop2: 2 }).findById(1);
      expect(await patch).to.equal(1);
      expect(await patch).to.equal(1);

      const find = Model1.query().findById(1);
      expect(await find).to.containSubset({ id: 1 });
      expect(await find).to.containSubset({ id: 1 });

      const deleteQuery = Model1.query().delete().where('model1Prop1', 'nobody');
      expect(await deleteQuery).to.equal(0);
      expect(await deleteQuery).to.equal(0);
    });

    it('should run an insert with onConflict() again', async () => {
      const query = Model1.query()
        .insert({ id: 2, model1Prop1: 'inserted' })
        .onConflict('id')
        .merge();

      await query;
      await query;
      expect(await Model1.query().findById(2)).to.containSubset({ model1Prop1: 'inserted' });
    });
  });
};
