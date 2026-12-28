import type {
  AnyModelConstructor,
  DefaultQueryBuilderState,
  Model,
  QueryBuilder,
  QueryBuilderState,
} from 'objection';

/**
 * Makes `delete()` set a column to the time of the delete instead of deleting
 * the rows, and leaves the deleted rows out of every find, also in relations.
 *
 * ```ts
 * class Review extends softDelete()(Model) {
 *   static tableName = 'reviews';
 * }
 *
 * await Review.query().deleteById(1);
 * await Review.query().withDeleted();
 * ```
 */
declare function softDelete(
  options?: softDelete.SoftDeleteOptions,
): <MC extends AnyModelConstructor>(modelClass: MC) => softDelete.SoftDeleteModelClass<MC>;

declare namespace softDelete {
  export { softDelete, softDelete as default };

  export interface SoftDeleteOptions {
    /**
     * The column that holds the time of the delete, null for a row that isn't
     * deleted. Defaults to `'deletedAt'`.
     */
    column?: string;
  }

  /**
   * The query builder of a model with the plugin. At runtime it extends the
   * query builder class of the model, so its custom methods stay.
   */
  export interface SoftDeleteQueryBuilder<
    M extends Model,
    R = M[],
    S extends QueryBuilderState = DefaultQueryBuilderState<M, R>,
  > extends QueryBuilder<M, R, S> {
    '~rebind': SoftDeleteQueryBuilder<this['~M'], this['~R'], this['~S']>;

    /** Finds the deleted rows too. */
    withDeleted(): this;
    /** Finds, updates and deletes only the deleted rows. */
    onlyDeleted(): this;
    /** Clears the column of the deleted rows, which makes them visible again. Resolves to the number restored. */
    restore(): this['~count'];
    /** Deletes the rows for real. */
    hardDelete(): this['~count'];
  }

  /** What the plugin adds to an instance of a model class. */
  export interface SoftDeleteModel {
    QueryBuilderType: SoftDeleteQueryBuilder<this & Model, (this & Model)[]>;
  }

  /** The model class that the plugin returns. */
  export type SoftDeleteModelClass<MC extends AnyModelConstructor> = Pick<MC, keyof MC> & {
    new (...args: any[]): InstanceType<MC> & SoftDeleteModel;
    QueryBuilder: {
      new (...args: any[]): SoftDeleteQueryBuilder<any>;
      prototype: SoftDeleteQueryBuilder<any>;
    };
    /** The column of the option `column`. */
    readonly softDeleteColumn: string;
  };
}

export = softDelete;
