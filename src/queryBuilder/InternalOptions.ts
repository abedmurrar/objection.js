class InternalOptions {
  declare keepImplicitJoinProps: boolean;
  declare returnImmediatelyValue: unknown;
  declare isInternalQuery: boolean;
  // Set by `upsertGraph()` for patches of rows that it fetched through their
  // relations: they are filtered by their ids only (#135).
  declare skipRelationFilter: boolean;
  declare debug: boolean;
  declare schema: string | undefined;
  // Of a subquery that the app doesn't see: it's in the schema of its query.
  declare takesSchema: boolean;

  constructor() {
    this.keepImplicitJoinProps = false;
    this.returnImmediatelyValue = undefined;
    this.isInternalQuery = false;
    this.skipRelationFilter = false;
    this.debug = false;
    this.schema = undefined;
    this.takesSchema = false;
  }

  clone(): this {
    const copy = new (this.constructor as new () => this)();

    copy.keepImplicitJoinProps = this.keepImplicitJoinProps;
    copy.returnImmediatelyValue = this.returnImmediatelyValue;
    copy.isInternalQuery = this.isInternalQuery;
    copy.skipRelationFilter = this.skipRelationFilter;
    copy.debug = this.debug;
    copy.schema = this.schema;
    copy.takesSchema = this.takesSchema;

    return copy;
  }
}

export { InternalOptions };
