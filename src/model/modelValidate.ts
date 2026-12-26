import { clone } from './modelClone';
import type { Model, ModelClass, ModelJson, ModelOptions } from './Model';
import type { ValidatorArgs } from './Validator';
import { omitQueryProps } from './modelQueryProps';
import { AjvValidator } from './AjvValidator';
import { hasModelMarker } from '../utils/markers';

function validate(
  model: Model,
  json: ModelJson | null | undefined,
  options: ModelOptions = {},
): ModelJson {
  json = json || model;

  const inputJson = json;
  const keptRelations: string[] = [];
  const validatingModelInstance = hasModelMarker(inputJson);

  if (options.skipValidation) {
    return json;
  }

  // Only asked for a model instance, as other json isn't copied: the question
  // costs a little for each model that has something to validate.
  if (validatingModelInstance && hasNothingToValidate(model)) {
    return json;
  }

  if (validatingModelInstance) {
    // Strip away internal stuff. The model holds the internal form, which is
    // also what `$setJson` validates: it calls `$parseJson` before
    // `$validate`. `$toJson()` would give the external form, without hidden
    // properties and with virtual attributes.
    //
    // The loaded relations are kept as they are, not copied, so that
    // validators see them in graph inserts and patches like in `insert()`,
    // where they validate the input. Before 5.0 they were left out.
    json = clone(json as Model, true, true, keptRelations);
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
    restoreRelations(inputJson as Model, json, keptRelations);
    return (inputJson as Model).$set(omitQueryProps(inputJson as Model, json));
  } else {
    return json;
  }
}

// Whether validating `model` would change and check nothing: its class has no
// `jsonSchema`, and none of the methods that would see the json are overridden.
// A model instance was cloned for it anyway, with a deep copy of each of its
// JSON values, and the clone was set back on it.
function hasNothingToValidate(model: Model): boolean {
  const modelClass = model.constructor as ModelClass;

  if (modelClass.getJsonSchema()) {
    return false;
  }

  const defaults = model.$objectionModelClass.prototype;
  const validator = modelClass.getValidator();

  return (
    model.$beforeValidate === defaults.$beforeValidate &&
    model.$afterValidate === defaults.$afterValidate &&
    model.$set === defaults.$set &&
    validator.beforeValidate === AjvValidator.prototype.beforeValidate &&
    validator.validate === AjvValidator.prototype.validate &&
    validator.afterValidate === AjvValidator.prototype.afterValidate
  );
}

// Puts the loaded relations of the model back in `json` where a validator
// replaced one, so that `$set()` doesn't copy the change to the model. It reads
// only the relations the model has: reading the others would look each one up
// through the prototype chain of the model, which made validated graph inserts
// 1.7% slower. A relation that a validator adds, like a schema default, is
// copied to the model, as before 5.0.
function restoreRelations(model: Model, json: ModelJson, relationNames: string[]): void {
  for (let i = 0; i < relationNames.length; ++i) {
    const name = relationNames[i];
    const value = (model as ModelJson)[name];

    if (json[name] !== value) {
      json[name] = value;
    }
  }
}

export { validate };
