/** The one script of both interim pages. Messages are set as text, never as markup. */
export const interimScript = `'use strict';
const message = document.getElementById('message');
const say = (text) => {
  message.textContent = text;
};
const post = (path, body) =>
  fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'same-origin',
  });
const reasonOf = async (response) => {
  try {
    return (await response.json()).error.message;
  } catch {
    return 'Something went wrong. Try again.';
  }
};
// Where to go after signing in: only an address on this site, resolved the way the browser will.
const nextOf = () => {
  const next = new URLSearchParams(location.search).get('next');
  if (next === null) return '/';
  try {
    const target = new URL(next, location.origin);
    return target.origin === location.origin ? target.pathname + target.search + target.hash : '/';
  } catch {
    return '/';
  }
};

const signIn = document.getElementById('sign-in-form');
if (signIn !== null) {
  signIn.addEventListener('submit', async (event) => {
    event.preventDefault();
    say('');
    const response = await post('/api/auth/password/login', {
      email: document.getElementById('email').value,
      password: document.getElementById('password').value,
    });
    if (response.ok) location.replace(nextOf());
    else say(await reasonOf(response));
  });
}

const setPassword = document.getElementById('set-password-form');
if (setPassword !== null) {
  // The token is in the part after the #, which is never sent to a server; take it out of the address at once.
  const token = location.hash.slice(1);
  history.replaceState(null, '', location.pathname);
  setPassword.addEventListener('submit', async (event) => {
    event.preventDefault();
    say('');
    const first = document.getElementById('new-password').value;
    if (first !== document.getElementById('again').value) {
      say('The two passwords are not the same.');
      return;
    }
    const response = await post('/api/auth/password/reset', { token, newPassword: first });
    if (response.ok) location.replace('/sign-in.html');
    else say(await reasonOf(response));
  });
}
`;
