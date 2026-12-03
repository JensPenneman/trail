/** The codes the sync counts a refused line under: the code of the rule or error the import itself meets for the same line. */
export const lineCodes = {
  invalid: 'core.validation',
  unknownPerson: 'devices.unknown_person',
  personTwice: 'people.already_imported',
  deviceTwice: 'devices.already_imported',
} as const;
