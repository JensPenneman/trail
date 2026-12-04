import { field, shape } from '@keelwerk/core';
import { preferenceChoices } from './preference-choices.ts';

/** A person as their own sign-in sees them; a preference never set is absent. */
export const profile = shape({
  id: field.string(),
  email: field.string().optional(),
  displayName: field.string().optional(),
  isAdmin: field.boolean(),
  timeZone: field.string(),
  joinedAt: field.instant().optional(),
  mapStyle: field.enum(preferenceChoices.mapStyle).optional(),
  level: field.enum(preferenceChoices.level).optional(),
  heat: field.enum(preferenceChoices.heat).optional(),
  color: field.enum(preferenceChoices.color).optional(),
  showOwnActivity: field.boolean().optional(),
});
