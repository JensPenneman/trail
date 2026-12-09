# The operator's programs

How each program of `apps/trail/ops` is used, in what order, what it checks and what it prints. It
names no server, address, path, account or secret: those belong to whoever runs the deployment.

Every program is a Node file run inside the app's container (for example `docker exec -i <app
container> node apps/trail/ops/<program>.ts ...`), with the app's own settings in its environment.

## What every program does

- It prints one line of counts (JSON) to standard output, or, when it refuses, one line `{"code": ...}`
  (standard output for `export` and `import`, standard error for the others). It never prints a
  position, a name, a token, a password, a key, an address or a database's own message.
- Exit 0 means it did what it says; 1 means it refused or failed (the code says why); 2 means it
  needs a terminal and has none.
- It ends by itself: its runtime and its database connections are closed whether it succeeded or
  not, and it is not meant to run beside another program of this list (one at a time).
- It waits at most 60 seconds for a database that does not answer, then ends with one line.

## The programs

| Program                                          | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | What it checks first                                                                                                                                                                                                                         |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `setup.ts`                                       | Makes the backend and the tenant of the configured domain, once. Prints `{"backends":n,"tenants":n}`; a run again prints zeros.                                                                                                                                                                                                                                                                                                                                                                                                                                                            | A domain is set; a tenant that holds another domain refuses (`domain_changed`).                                                                                                                                                              |
| `export.ts --out <file>`                         | Reads the former app's database in one read-only snapshot into a file (mode 0600) and its SHA-256 beside it. Prints counts per kind of line and the digest.                                                                                                                                                                                                                                                                                                                                                                                                                                | The file is new, absolute and outside any git checkout; no other session of the database role is open (the former app must be stopped).                                                                                                      |
| `import.ts --file <file>`                        | Reads the export into the empty tenant and records the import. Prints the counts. `--check-only` reads and judges everything and writes nothing (it starts no runtime). Without `--file`, the lines come on standard input with `--sha256 <hex>`.                                                                                                                                                                                                                                                                                                                                          | The SHA-256 of the file against its sidecar, the form and order of every line, the counts of the closing line against what was read and placed, an empty tenant (`tenant_not_empty`) and no earlier import (`import_recorded`).              |
| `requeue.ts [--wait]`                            | Queues the whole history for processing and the day figures (the steps `processing.requeueAll`, then `tracks.requeueDays`; name one to run only it). Prints the steps and the counts of processing's tables. `--wait` ends only when the queue has been empty three reads in a row.                                                                                                                                                                                                                                                                                                        | Only those two steps are accepted.                                                                                                                                                                                                           |
| `sign-in-link.ts <email>`                        | Prints, to the terminal only, the link on which the person sets a password (valid 30 minutes, one use; a run again retires the earlier link).                                                                                                                                                                                                                                                                                                                                                                                                                                              | Standard output is a terminal; the address belongs to a person.                                                                                                                                                                              |
| `passkey-link.ts <email> [--add]`                | Prints, to the terminal only, a one-time link `<origin>/link#<token>` (15 minutes, one use) on which the person registers a passkey without a session. A person with no sign-in subject gets one stored first; `--add` allows a subject that already holds a passkey.                                                                                                                                                                                                                                                                                                                      | Standard output is a terminal; an address is given; PUBLIC_URL passes the relying party's checks (https, or http on localhost; no credentials or path; host is TRAIL_TENANT_DOMAIN); the address belongs to a person (no call before these). |
| `relying-party.ts [--abandon-existing-passkeys]` | Sets the tenant's passkey relying party to the host of PUBLIC_URL and its origin (`auth.setRelyingParty`); a run again replaces the row, and it ends the sign-ins in progress. Moving the host while passkeys exist is refused (`auth.relying_party_in_use`, nothing changed) unless the switch is given: then every passkey bound to the old host stays listed but no longer works, and each person enrols a new one with `passkey-link.ts <email> --add` (the add option is required here). `--help` and `-h` print the help; any other argument prints it and exits 2, running nothing. | PUBLIC_URL is https (http only on localhost), has no path, and its host is TRAIL_TENANT_DOMAIN.                                                                                                                                              |
| `replay-to-old.ts`                               | The way back: sends the positions the new app took in to the former app (below).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | A device token typed at a hidden prompt, in the shape of a token.                                                                                                                                                                            |

The relying party is set only through this command: the framework's generic command line also has an abandon option, and it is not the supported way.

After an import nothing is processed until `requeue.ts` has run. It is safe to repeat: a day that is
queued already is not queued twice, and a history that is processed is processed again to the same
rows. The queue is worked by the running app, so `--wait` needs the app up; Ctrl-C ends the wait and
what is queued stays queued.

## Order of a move to this app (what each step needs from the one before)

1. Deploy the stack (see "The stack" below) and run `setup.ts`.
2. Stop the former app, so that its database has no other session and no upload is taken in.
3. Take a dump of the former app's database with its own tools, and keep it until the move is settled.
4. `export.ts --out <file>`; copy nothing else. Then `import.ts --file <file> --check-only`, then
   `import.ts --file <file>`. The counts of the import equal the export's closing line, or it refuses.
5. `requeue.ts --wait`.
6. Read-only checks, then point the address at this app. `sign-in-link.ts` for the person, or
   `passkey-link.ts <email> [--add]` for a person who needs a passkey.
7. To go back: point the address at the former app, start it, then run the replay for what the new
   app took in meanwhile.

Delete the export file once its counts match: it holds the whole history in the clear.

One check belongs to the edge in front of the app, not to a program here: a phone may send its device
token in the query of `/api/overland` (`?token=`), so the edge's access log must not record the
query string of that path. Look at one logged upload before the move; if the query is there, turn
it off for that path.

## The way back: `replay-to-old.ts`

```
node apps/trail/ops/replay-to-old.ts --device <device id> --since <instant> \
  --to <address of the former app> --state <absolute path of a state file>
```

- It asks for the device token at a hidden prompt (a terminal is required; nothing else supplies
  it) and sends it only in the `Authorization` header of its posts.
- It reads the device's stored positions recorded at or after `--since`, oldest first, and posts them
  to `<address>/api/overland` in batches of 1,000. A batch counts only when the former app answers
  exactly what it answers a phone's upload it took in.
- The state file keeps the times of the positions the former app took in (no coordinates). A run
  again, also after a stop and also when the new app has taken in more meanwhile, sends none of them
  twice. A state file belongs to one device and one `--since`.
- Choose `--since` as the moment the former app stopped, less the longest a phone may hold its
  uploads back: the former app ignores a position it holds, so sending a few too many is harmless,
  while one recorded before `--since` and uploaded later is never sent.
- Only positions are replayed; visits, trips and device events the new app took in are not.
- Codes: `bad_token`, `no_target`, `no_state`, `bad_since`, `state_differs`, `former_refused`,
  `former_unreachable`, `not_a_terminal`, `interrupted`.

## The stack and its dumps

The compose file in `next/.launchway` starts, in this order: the database, `roles` (the database and
its two roles), `predump`, `migrate`, `setup`, `app`; `backup` runs beside them.

- `predump` takes a dump of the database and a copy of the ledger before any migration changes a
  row. `migrate` waits for it and for its success: a dump that fails, or cannot be read back, stops the
  deploy with the schema and the rows as they were. It runs again at every deploy.
- `backup` takes one dump and one ledger copy a day (UTC, from the hour set in `BACKUP_HOUR`, 3 unless
  set). A dump that fails does not end the container: its line is printed, and the next tick (15 minutes
  on) tries again until the day's dump file is in place; a failure after that (the ledger copy, the pruning)
  is not repeated that day. Each dump service has a memory cap of 2.5 GiB (`x-dump-memory` in the compose file).
- After a dump is read back, its step keeps the 5 newest dumps of `daily` and the 2 newest of
  `pre-migrate` (by the time stamp in the name) and deletes the older ones with their ledger copies.
  A dump in the making, and a file that is not a dump of the service, are never counted or touched;
  if the listing fails, nothing is deleted and the step fails.
- A dump counts only after `pg_restore --list` can read it back; each prints one line, `{"dump":"ok",
  "entries":<table-data entries>,"ledger":<0 or 1>}`, or fails with `{"dump":"failed","step":...}` on
  standard error. The files are `pre-migrate/trail-<UTC>-<commit>.dump` and `daily/trail-<UTC>.dump`, each
  with a `.ledger.tar`, in the backups volume.
- A dump holds the database as it is: ciphertext for every sealed field, and in the clear only the
  fields that are not sealed (identifiers, kinds, counts, times of rows, names of tables). It holds no
  key. The master key is kept apart from every copy; without it a copy opens nothing, with it a copy
  opens everything: copy dumps off the host, and keep the key where the dumps are not.
- A ledger copy is a tar of the ledger directory taken while the app may be appending: the last
  record of the copy can be cut short.
- A dump of the current state now, whatever the day's: run the `backup` image's script with the mode
  `now` (the service's own command, with `now` for `daily`).
- To restore: the roles exist (the `roles` step) and the database is empty and owned by the owner
  role; then, as the database server's superuser (the tables force row-level security, so no other
  role can load them), `pg_restore --dbname=<database> <dump>` (not `--no-owner`: the tables must belong
  to the owner role); put the ledger copy back into the ledger volume, set the same master key, start
  the app. The restore of a dump into an empty database is tried by
  this repository's tests; a restore of a whole deployment is tried at the rehearsal.

## Limits the stack stands on

- The app's memory cap is 1,536 MiB, equal to its swap limit. A program run with `docker exec` shares
  the app's cap, so the app's memory and the program's add up. A program holds little itself (one
  hour of records and one batch of at most 4 MiB), but Node lets its heap grow far before it collects:
  an import of 604,800 positions peaked at 824 MiB as it comes and at 448 MiB with the heap capped
  at 192 MiB, in the same time. Run the long programs (`import`, `requeue --wait`) with the cap, by adding
  `--env NODE_OPTIONS=--max-old-space-size=192` to the `docker exec`.
- The database's connection limit is 200: a keelwerk process holds up to 32 connections, the app and
  one program at a time and the one that closes an import make 96, a dump holds one, and the server
  keeps 3 for its superuser. Never run two programs at once.
