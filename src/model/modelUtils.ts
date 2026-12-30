const hiddenProps = ['$$queryProps'];

const staticHiddenProps = [
  '$$knex',
  '$$validator',
  '$$jsonSchema',
  '$$colToProp',
  '$$propToCol',
  '$$relationMappings',
  '$$relations',
  '$$relationNames',
  '$$jsonAttributes',
  '$$parsedJsonAttributes',
  '$$columnNameMappers',
  '$$tableMetadata',
  '$$readOnlyAttributes',
  '$$idRelationProperty',
  '$$virtualAttributes',
];

function defineNonEnumerableProperty(obj: object, prop: PropertyKey, value: unknown): void {
  Object.defineProperty(obj, prop, {
    enumerable: false,
    writable: true,
    configurable: true,
    value,
  });
}

// Give `model` back the props that it left out of its database JSON, as
// returned by `$omitFromDatabaseJson()` before more were left out.
function restoreOmitFromDatabaseJson(model: object, props: string[] | undefined): void {
  if (props) {
    defineNonEnumerableProperty(model, '$$omitFromDatabaseJson', props);
  } else {
    delete (model as { $$omitFromDatabaseJson?: string[] }).$$omitFromDatabaseJson;
  }
}

export { hiddenProps, staticHiddenProps, defineNonEnumerableProperty, restoreOmitFromDatabaseJson };
