/** The interim sign-in page: no inline script or style; its one script is `/interim-sign-in.js`. */
export const signInPage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Sign in to Trail</title>
</head>
<body>
<main>
<h1>Sign in to Trail</h1>
<form id="sign-in-form">
<p><label>E-mail address <input id="email" name="email" type="email" autocomplete="username" required></label></p>
<p><label>Password <input id="password" name="password" type="password" autocomplete="current-password" required></label></p>
<p><button type="submit">Sign in</button></p>
<p id="message" role="alert"></p>
</form>
</main>
<script src="/interim-sign-in.js"></script>
</body>
</html>
`;
