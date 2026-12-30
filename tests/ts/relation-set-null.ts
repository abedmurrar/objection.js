import { Model, type RelationMappings, ref } from '../../';

class Studio extends Model {
  static tableName = 'studios';
}

class Movie extends Model {
  static tableName = 'movies';

  static relationMappings: RelationMappings = {
    studio: {
      relation: Model.BelongsToOneRelation,
      modelClass: Studio,
      join: {
        from: ['movies.studioId', 'movies.tenantId'],
        to: ['studios.id', 'studios.tenantId'],
        setNull: 'movies.studioId',
      },
    },
    otherStudio: {
      relation: Model.BelongsToOneRelation,
      modelClass: Studio,
      join: {
        from: ['movies.studioId', 'movies.tenantId'],
        to: ['studios.id', 'studios.tenantId'],
        setNull: [ref('movies.studioId'), 'movies.tenantId'],
      },
    },
    wrong: {
      relation: Model.BelongsToOneRelation,
      modelClass: Studio,
      // @ts-expect-error setNull takes columns, not a flag.
      join: { from: 'movies.studioId', to: 'studios.id', setNull: true },
    },
  };
}

export { Movie };
