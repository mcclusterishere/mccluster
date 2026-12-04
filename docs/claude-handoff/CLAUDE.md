# Equity Uprise App workspace (Prime)

This folder holds worktrees of `mcclusterishere/mccluster` plus session reports. It is not a git
repository itself. Each worktree has its own `AGENTS.md` and `CLAUDE.md`; those are the law inside it.

## Work state lives in checkpoints, not in the conversation

The state of every workstream is in `.mccluster/workstreams/` (schema `mccluster-workstream/1`). A
session-start hook injects the resume packet. Trust it over any conversation summary, and verify
branch heads with git before acting on them.

Checkpoint as you go, with the node at
`%LOCALAPPDATA%\OpenAI\Codex\runtimes\cua_node\bbc9141fe9f920ac\bin\node.exe`:

- after every owner decision: `checkpoint.mjs event <id> --kind decision --text "..." --by owner`
- after every commit or push: `checkpoint.mjs set <id> --head <sha>` and an event of kind `done`
- after every result you checked against evidence: kind `verified`, with `--evidence <path>`
- when something blocks or stops blocking: kind `blocker` / `unblocked`
- anything left unfinished or unverified at the end of a turn: kind `open`
- new line of work: `checkpoint.mjs set <new-id> --title .. --goal .. --status active`

Before a turn ends, the `--next` of each workstream you touched must say what the next session
should do first. Never put credentials, tokens, key material or transcripts in a checkpoint; the
tool refuses the common formats, and you are still responsible for the rest.

`node .mccluster/checkpoint.mjs resume --max-chars 60000` prints everything; `check` validates.
