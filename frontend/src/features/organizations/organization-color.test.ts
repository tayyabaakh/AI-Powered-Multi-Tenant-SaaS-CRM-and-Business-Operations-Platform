import { expect, it } from 'vitest';
import { assignOrganizationColors, ORGANIZATION_COLORS } from './organization-color';

const memberships = Array.from({ length: 20 }, (_, index) => ({
  organizationId: `organization-${index}`,
  joinedAt: new Date(2026, 0, index + 1).toISOString(),
}));

it('gives different colors while there are enough, and always a color', () => {
  const eight = assignOrganizationColors(memberships.slice(0, ORGANIZATION_COLORS.length));
  expect(new Set(eight.values()).size).toBe(ORGANIZATION_COLORS.length);
  expect([...assignOrganizationColors(memberships).values()].every(Boolean)).toBe(true);
});

it('keeps a color when another organization is joined, whatever the order of the list', () => {
  const before = assignOrganizationColors(memberships.slice(0, 5));
  const after = assignOrganizationColors(memberships.slice(0, 6).reverse());
  for (const [id, color] of before) expect(after.get(id)).toBe(color);
});
