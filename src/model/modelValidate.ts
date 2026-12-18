import { clone } from './modelClone';
import type { Model, ModelClass, ModelJson, ModelOptions } from './Model';
import type { ValidatorArgs } from './Validator';
import { omitQueryProps } from './modelQueryProps';

function validate(
  model: Model,
  json: ModelJson | null | undefined,
  options: ModelOptions = {},
): ModelJson {
  json = json || model;

  const inputJson = json;
  let addedRelations = false;
  const validatingModelInstance = inputJson && inputJson.$isObjectionModel;

  if (options.skipValidation) {
    return json;
  }

  if (validatingModelInstance) {
    // Strip away relations and other internal stuff. The model holds the
    // internal form, which is also what `$setJson` validates: it calls
    // `$parseJson` before `$validate`. `$toJson()` would give the external
    // form, without hidden properties and with virtual attributes.
    //
    // The loaded relations are added back as they are, not copied, so that
    // validators see them in graph inserts and patches like in `insert()`,
    // where they validate the input. Before 5.0 they were left out.
    json = clone(json as Model, true, true);
    addedRelations = addRelations(inputJson as Model, json);
    // We can mutate `json` now that we took a copy of it.
    options = Object.assign({}, options, { mutable: true });
  }

  const modelClass = model.constructor as ModelClass;
  const validator = modelClass.getValidator();
  const args: ValidatorArgs = {
    options,
    model,
    json,
    ctx: Object.create(null),
  };

  validator.beforeValidate(args);
  json = validator.validate(args);
  validator.afterValidate(args);

  if (validatingModelInstance) {
    // If we cloned `json`, we need to copy the possible default values. The
    // model keeps its own relations.
    if (addedRelations) {
      removeRelations(inputJson as Model, json);
    }

    return (inputJson as Model).$set(omitQueryProps(inputJson as Model, json));
  } else {
    return json;
  }
}

// Returns true if the model had a relation loaded.
function addRelations(model: Model, json: ModelJson): boolean {
  const relationNames = (model.constructor as ModelClass).getRelationNames();
  let added = false;

  for (let i = 0; i < relationNames.length; ++i) {
    const value = (model as ModelJson)[relationNames[i]];

    if (value !== undefined) {
      json[relationNames[i]] = value;
      added = true;
    }
  }

  return added;
}

function removeRelations(model: Model, json: ModelJson): void {
  const relationNames = (model.constructor as ModelClass).getRelationNames();

  for (let i = 0; i < relationNames.length; ++i) {
    delete json[relationNames[i]];
  }
}

export { validate };
