/** The page a reset link opens: the new password twice; the link's token is read from the part after the `#`, which no server sees. */
export const setPasswordPage = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Choose a password for Trail</title>
</head>
<body>
<main>
<h1>Choose a password for Trail</h1>
<form id="set-password-form">
<p><label>New password (at least 15 characters) <input id="new-password" name="new-password" type="password" autocomplete="new-password" minlength="15" maxlength="256" required></label></p>
<p><label>The same password again <input id="again" name="again" type="password" autocomplete="new-password" minlength="15" maxlength="256" required></label></p>
<p><button type="submit">Set the password</button></p>
<p id="message" role="alert"></p>
</form>
</main>
<script src="/interim-sign-in.js"></script>
</body>
</html>
`;
