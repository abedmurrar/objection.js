import { isFunction } from '../utils/objectUtils';
import { isMisspelled } from '../utils/misspelled';
import { warnOnce } from '../utils/warning';
import type { ModelClass } from './Model';

// The static properties of a model class that do nothing without an error when their name has
// a typing mistake. Without a `tableName`, every query throws.
const SETTINGS = [
  'jsonSchema',
  'jsonAttributes',
  'virtualAttributes',
  'generatedColumns',
  'constraintFields',
  'modifiers',
  'filters',
  'modelPaths',
  'columnNameMappers',
  'pickJsonSchemaProperties',
  'cloneObjectAttributes',
  'defaultGraphOptions',
  'useLimitInFirst',
  'orderPagesById',
  'useAfterFindInGraphs',
  'useSqlCache',
  'usePreparedStatements',
  'warnAboutUnloadedProperties',
  'relatedFindQueryMutates',
  'relatedInsertQueryMutates',
];

// Those that can be functions or classes. An app's own `static filter(query) {}` isn't a
// mistyped `filters`.
const CALLED_SETTINGS = [
  'relationMappings',
  'idColumn',
  'concurrency',
  'QueryBuilder',
  'onCreateQuery',
  'createValidator',
  'createNotFoundError',
  'createValidationError',
  'beforeFind',
  'afterFind',
  'beforeInsert',
  'afterInsert',
  'beforeUpdate',
  'afterUpdate',
  'beforeDelete',
  'afterDelete',
];

const HOOKS = [
  '$beforeInsert',
  '$afterInsert',
  '$beforeUpdate',
  '$afterUpdate',
  '$beforeDelete',
  '$afterDelete',
  '$afterFind',
  '$beforeValidate',
  '$afterValidate',
  '$parseJson',
  '$formatJson',
  '$parseDatabaseJson',
  '$formatDatabaseJson',
];

const checkedClasses = new WeakSet<ModelClass>();

// Warns about properties of `modelClass` and the classes it extends that look like one of
// objection's with a typing mistake: `static jsonSchma` turned the validation off, and a
// `beforeInsert()` without the `$` never ran. Not an error, as a class can have properties of
// its own with such a name.
function warnAboutMistypedProperties(modelClass: ModelClass, baseClass: ModelClass): void {
  const classes: ModelClass[] = [];

  for (
    let it = modelClass;
    isFunction(it) && it !== baseClass;
    it = Object.getPrototypeOf(it) as ModelClass
  ) {
    classes.push(it);
  }

  const prototypes = classes.map((it) => it.prototype as object);

  for (const it of classes) {
    if (!checkedClasses.has(it)) {
      checkedClasses.add(it);
      warnAbout(it, 'static property', it, classes, meantSetting);
      warnAbout(it, 'method', it.prototype as object, prototypes, meantHook);
    }
  }
}

function warnAbout(
  modelClass: ModelClass,
  kind: string,
  target: object,
  chain: object[],
  findMeant: (name: string, isMethod: boolean) => string | undefined,
): void {
  for (const name of Object.getOwnPropertyNames(target)) {
    // `$$` is for the hidden properties of objection.
    if (name.startsWith('$$')) {
      continue;
    }

    // Doesn't call a getter.
    const isMethod = isFunction(Object.getOwnPropertyDescriptor(target, name)!.value);
    const meant = findMeant(name, isMethod);

    // With both, the other one is the app's own.
    if (meant !== undefined && !chain.some((it) => Object.hasOwn(it, meant))) {
      warnOnce(
        `The model class ${modelClass.name} has a ${kind} "${name}", which objection doesn't ` +
          `use. Did you mean "${meant}"?`,
        'OBJECTION_MODEL_PROPERTY',
      );
    }
  }
}

function meantSetting(name: string, isMethod: boolean): string | undefined {
  return (
    CALLED_SETTINGS.find((known) => isMistyped(name, known)) ??
    (isMethod ? undefined : SETTINGS.find((known) => isMistyped(name, known)))
  );
}

// `beforeInsert()` is one mistake away from `$beforeInsert()`. A `parseJson()` without the
// `$` can be a method of the app.
function meantHook(name: string): string | undefined {
  return HOOKS.find(
    (known) => isMistyped(name, known) && (name.startsWith('$') || /^\$(before|after)/.test(known)),
  );
}

function isMistyped(name: string, known: string): boolean {
  return name !== known && isMisspelled(name, known, known.length < 10 ? 1 : 2);
}

export { warnAboutMistypedProperties, meantSetting, meantHook };
