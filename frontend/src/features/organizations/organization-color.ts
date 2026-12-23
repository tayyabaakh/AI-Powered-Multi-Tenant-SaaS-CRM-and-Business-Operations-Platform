/** Dark enough for white text on all of them (at least 4.5:1). */
export const ORGANIZATION_COLORS = [
  '#14524a', // pine
  '#7a2e4d', // plum
  '#2b4c8c', // blue
  '#8f3d1f', // rust
  '#4b3f82', // violet
  '#6d5410', // olive
  '#1d5f7a', // petrol
  '#3d6424', // moss
];

/** For organizations that cannot be opened. */
export const INACTIVE_COLOR = '#5d6764';

interface Membership {
  organizationId: string;
  joinedAt: string;
}

function hash(text: string): number {
  let value = 0;
  for (const character of text) {
    value = (value * 31 + character.charCodeAt(0)) >>> 0;
  }
  return value;
}

/**
 * Gives each of a person's organizations a color. Colors repeat only when there are more
 * organizations than colors, and joining another organization does not change the earlier ones.
 */
export function assignOrganizationColors(memberships: Membership[]): Map<string, string> {
  const colors = new Map<string, string>();
  const oldestFirst = [...memberships].sort(
    (a, b) =>
      Date.parse(a.joinedAt) - Date.parse(b.joinedAt) ||
      a.organizationId.localeCompare(b.organizationId),
  );
  let free = [...ORGANIZATION_COLORS];
  for (const { organizationId } of oldestFirst) {
    if (free.length === 0) free = [...ORGANIZATION_COLORS];
    const [color] = free.splice(hash(organizationId) % free.length, 1);
    colors.set(organizationId, color as string);
  }
  return colors;
}
