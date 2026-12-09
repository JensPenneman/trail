import process, { env } from 'node:process';
import { abandonPasskeysSwitch, relyingPartyHelp, runRelyingParty } from './relying-party.ts';

if (process.argv.includes('--help')) {
  process.stdout.write(`${relyingPartyHelp}\n`);
} else {
  process.exitCode = await runRelyingParty(
    env,
    {
      out: (text) => process.stdout.write(`${text}\n`),
      err: (text) => process.stderr.write(`${text}\n`),
    },
    {},
    { abandonPasskeys: process.argv.includes(abandonPasskeysSwitch) },
  );
}
