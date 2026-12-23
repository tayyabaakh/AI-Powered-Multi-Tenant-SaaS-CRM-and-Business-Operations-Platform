/** Matches text anywhere. `%` and `_` are ordinary characters to someone who searches. */
export const toLikePattern = (search: string): string => `%${search.replace(/[\\%_]/g, '\\$&')}%`;
