# Agent Runbook

## Start a dev server
1. Confirm the user requested a dev server in this chat turn.
2. Run `npm run ports:status` to list active listeners.
3. If the target port is free, run `npm run dev:guarded`.
4. If the port is busy and belongs to this project, report "server already running" and attach instead of spawning a duplicate.

## Stop one owned server

Use the PID and port printed by `npm run dev:guarded` for your task.
Start with `npm run ports:free -- --pid <PID> --port <port> --dry-run`.
Remove `--dry-run` only after the check confirms the expected listener.
The Windows alias `ports:free:win` takes the same arguments.

The command checks ownership twice. It leaves ambiguous listeners alone.
Linux and macOS need `lsof`. Windows requires an absolute entrypoint, as
launched by `dev:guarded`. Use the original terminal for other launches.

## Branch workflow

1. Use one issue and an isolated branch. Review the existing changes first.
2. Run `npm run verify:local` and `npm run verify:affected -- --run`.
3. Record what ran and any pending proof. Keep the normal Git hooks enabled.
4. Push the reviewed branch. Hosted CI supplies the clean-checkout and release checks.
