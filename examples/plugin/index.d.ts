import type {
  AnyModelConstructor,
  DefaultQueryBuilderState,
  Model,
  QueryBuilder,
  QueryBuilderState,
} from 'objection';

/**
 * Records who created and who last changed each row, from the session given
 * to a query with `.session()`.
 *
 * ```ts
 * class Movie extends session()(Model) {
 *   static tableName = 'movies';
 * }
 *
 * await Movie.query().session({ userId: 7 }).insert({ title: 'Paper Boats' });
 * ```
 */
declare function session(
  options?: session.SessionOptions,
): <MC extends AnyModelConstructor>(modelClass: MC) => session.SessionModelClass<MC>;

declare namespace session {
  export { session, session as default };

  /** What `.session()` takes. `userId` goes into the `createdBy` and `modifiedBy` columns. */
  export interface Session {
    userId: string | number;
  }

  /** The names of the columns, or `false` to leave one out. */
  export interface SessionOptions {
    createdAt?: string | false;
    createdBy?: string | false;
    modifiedAt?: string | false;
    modifiedBy?: string | false;
  }

  /**
   * The query builder of a model with the plugin. `'~rebind'` tells the
   * types to keep it after methods like `findById()` and `first()`.
   */
  export interface SessionQueryBuilder<
    M extends Model,
    R = M[],
    S extends QueryBuilderState = DefaultQueryBuilderState<M, R>,
  > extends QueryBuilder<M, R, S> {
    '~rebind': SessionQueryBuilder<this['~M'], this['~R'], this['~S']>;

    /** Gives the hooks of the query, and of the queries it starts, the session. */
    session(session: Session): this;
  }

  /** What the plugin adds to an instance of a model class. */
  export interface SessionModel {
    QueryBuilderType: SessionQueryBuilder<this & Model, (this & Model)[]>;
  }

  /**
   * The model class that the plugin returns: the class it was given, with the
   * query builder of the plugin.
   */
  export type SessionModelClass<MC extends AnyModelConstructor> = Pick<MC, keyof MC> & {
    new (...args: any[]): InstanceType<MC> & SessionModel;
    QueryBuilder: {
      new (...args: any[]): SessionQueryBuilder<any>;
      prototype: SessionQueryBuilder<any>;
    };
  };
}

export = session;
