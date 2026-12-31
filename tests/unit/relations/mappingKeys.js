const expect = require('expect.js');
const { Model } = require('../../../');

// A mistake in an optional key of a relation mapping was left out without an error.
describe('the keys of a relation mapping', () => {
  class Tag extends Model {
    static tableName = 'tags';
  }

  const relationOf = (type, change) => {
    const mapping = {
      relation: Model[type],
      modelClass: Tag,
      join:
        type === 'ManyToManyRelation'
          ? {
              from: 'items.id',
              through: { from: 'item_tags.itemId', to: 'item_tags.tagId' },
              to: 'tags.id',
            }
          : { from: 'items.id', to: 'tags.itemId' },
    };

    change(mapping);

    class Item extends Model {
      static tableName = 'items';
      static relationMappings = { tags: mapping };
    }

    return Item.getRelation('tags');
  };

  const hasMany = (keys) => relationOf('HasManyRelation', (it) => Object.assign(it, keys));
  const inJoin = (keys) => relationOf('HasManyRelation', (it) => Object.assign(it.join, keys));
  const inThrough = (keys) =>
    relationOf('ManyToManyRelation', (it) => Object.assign(it.join.through, keys));

  const expectError = (call, text) => {
    expect(call).to.throwException((err) => {
      expect(err.message).to.equal(`Item.relationMappings.tags: ${text}`);
    });
  };

  it('throw for a typing mistake', () => {
    const filter = { active: true };

    for (const key of ['fitler', 'filters', 'filtr', 'Filter', 'fillter', 'filler']) {
      expectError(() => hasMany({ [key]: filter }), `unknown key "${key}". Did you mean "filter"?`);
    }

    for (const [key, meant] of [
      ['modfy', 'modify'],
      ['beforInsret', 'beforeInsert'],
      ['beforeinsert', 'beforeInsert'],
    ]) {
      expectError(
        () => hasMany({ [key]: () => {} }),
        `unknown key "${key}". Did you mean "${meant}"?`,
      );
    }

    expectError(
      () => inJoin({ setNul: 'tags.itemId' }),
      'unknown key "setNul" in join. Did you mean "setNull"?',
    );
    expectError(
      () => inThrough({ extras: ['order'] }),
      'unknown key "extras" in join.through. Did you mean "extra"?',
    );
    expectError(
      () => inThrough({ fitler: filter }),
      'unknown key "fitler" in join.through. Did you mean "filter"?',
    );
  });

  it('throw in the wrong place', () => {
    expectError(
      () => relationOf('ManyToManyRelation', (it) => Object.assign(it, { extra: ['order'] })),
      'unknown key "extra". Did you mean "extra" in join.through?',
    );
    expectError(
      () => hasMany({ setNull: 'tags.itemId' }),
      'unknown key "setNull". Did you mean "setNull" in join?',
    );
  });

  it('throw for modify with filter, and for a beforeInsert that is not a function', () => {
    const both = { modify: (query) => query.orderBy('id'), filter: { active: true } };

    expectError(
      () => hasMany(both),
      'modify and filter are two names of one option, so only one of them can be given.',
    );
    expectError(
      () => inThrough(both),
      'modify and filter in join.through are two names of one option, so only one of them can be given.',
    );
    expectError(() => hasMany({ beforeInsert: 'name' }), 'beforeInsert must be a function.');
  });

  it('can be the known ones, and others of the app', () => {
    hasMany({ modify: { active: true }, beforeInsert: () => {} });
    hasMany({ filter: { active: true }, modify: undefined, beforeInsert: null });
    inThrough({ extra: ['order'], filter: { active: true }, beforeInsert: () => {} });
    hasMany({
      description: 'text',
      folder: 'a',
      modifiers: [],
      extraInfo: 1,
      notify: true,
      meta: {},
    });
  });
});
