/** The load of the person a sign-in subject belongs to: the one way a user action finds its person. */
export const ofSubject = (subject: string) => ({ where: { authSubject: subject } });
