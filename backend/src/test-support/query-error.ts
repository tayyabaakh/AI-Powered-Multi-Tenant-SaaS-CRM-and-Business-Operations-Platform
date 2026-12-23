/** The error of PostgreSQL itself, for queries that do not go through the helpers in `db/tenant.ts`. */
export const withDatabaseError = <T>(query: PromiseLike<T>): Promise<T> =>
  Promise.resolve(query).catch((error: unknown) => {
    throw (error as Error).cause ?? error;
  });
