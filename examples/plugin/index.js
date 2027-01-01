'use strict';

// A plugin that records who created and who last changed each row. The
// session, like the logged-in user of a request, is given to a query with
// `.session()`, and the hooks write it into the row.
//
// A plugin is a mixin: a function that takes a model class and returns a
// subclass of it. It never changes the class it's given, or `Model`, or
// `QueryBuilder`: several plugins can then be stacked, in any order.
//
// A plugin with options is a function that returns the mixin:
//
//   class Movie extends session({ modifiedBy: false })(Model) {}

const DEFAULTS = {
  createdAt: 'createdAt',
  createdBy: 'createdBy',
  modifiedAt: 'modifiedAt',
  modifiedBy: 'modifiedBy',
};

function session(options = {}) {
  // Check the options when the plugin is applied, so that a typo like
  // `{ createdOn: false }` is an error at startup and not a column that
  // quietly keeps its default.
  for (const [name, value] of Object.entries(options)) {
    if (!Object.hasOwn(DEFAULTS, name)) {
      throw new TypeError(`session(): unknown option ${JSON.stringify(name)}`);
    }

    if (value !== false && (typeof value !== 'string' || value === '')) {
      throw new TypeError(`session(): option ${name} must be a column name or false`);
    }
  }

  const columns = { ...DEFAULTS, ...options };

  return (Model) => {
    // Extend the model's own query builder class, not objection's
    // `QueryBuilder`: another plugin may have extended it already, and its
    // methods have to stay.
    class SessionQueryBuilder extends Model.QueryBuilder {
      // Stores the session in the query context. The context is shared by
      // all the queries the builder starts, like the inserts of the related
      // rows in `insertGraph()`, and the hooks get it. `context()` merges, so
      // other plugins' data in the context stays.
      session(session) {
        return this.context({ session });
      }
    }

    // No name for the class: it then has the name of the class it extends,
    // which objection uses in its error messages.
    return class extends Model {
      static QueryBuilder = SessionQueryBuilder;

      // Hooks can be async. Always call the super method first: the model, or
      // another plugin, may have its own.
      async $beforeInsert(context) {
        await super.$beforeInsert(context);

        if (context.session) {
          set(this, columns.createdAt, new Date());
          // The session wins over what the client sent: a request can't
          // pretend to be someone else with `{ createdBy: 'x' }`.
          set(this, columns.createdBy, context.session.userId);
        }
      }

      async $beforeUpdate(opt, context) {
        await super.$beforeUpdate(opt, context);

        if (context.session) {
          // A patch from a client can't change who created the row.
          remove(this, columns.createdAt);
          remove(this, columns.createdBy);
          set(this, columns.modifiedAt, new Date());
          set(this, columns.modifiedBy, context.session.userId);
        }
      }
    };
  };
}

function set(model, column, value) {
  if (column !== false) {
    model[column] = value;
  }
}

function remove(model, column) {
  if (column !== false) {
    delete model[column];
  }
}

module.exports = session;
module.exports.session = session;
module.exports.default = session;
