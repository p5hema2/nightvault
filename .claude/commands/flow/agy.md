---
description: Calls the Antigravity CLI (`agy`) non-interactively as a second model -- its flags, the model and effort rules, the output and the exit-code traps. Use before running `agy`, or when the operator types `/flow:agy [<question>]`.
argument-hint: '[<question>]'
---
<!-- managed by the flow -- an update replaces this file -->

# `agy` -- non-interactive use

With a question, ask it by `node .claude-flow/scripts/lanes/agy.mjs --model gemini-4-neon-low`, the question on
stdin with every file it needs inlined (the wrapper allows no tool), and report the answer as input, not evidence.

```bash
agy -p "<prompt>" --model gemini-4-neon-low --output-format json
```

`-p` runs exactly one turn and exits. `agy models` prints the current list, each ID with its effort as a suffix; the
names move. A question takes a cheap one, such as `gemini-4-neon-low`; a review takes the highest Gemini the list
offers, such as `gemini-4-neon-xhigh`.

## As an external reviewer

`node .claude-flow/scripts/lanes/agy.mjs` takes the prompt on stdin, puts it inline with "use no tools" ahead of it,
runs `agy` in plan mode, so it edits nothing, and prints the `response` only when the three checks of
[the exit code](#never-trust-the-exit-code-alone) hold, exit 1 with the reason otherwise. Every argument goes to
`agy`. It reviews only where the person names it under `external_reviewers` in `.claude-flow/config.local.yaml`
([external reviewers](../../../.claude-flow/rules/flow/5-worker/11-review.md#external-reviewers)); when `agy models`
no longer lists its model, change the model there.

## Flags

| Flag | Values |
| --- | --- |
| `-p`, `--print`, `--prompt` | the prompt string; mutually exclusive with `-i` |
| `--model` | see `agy models`, and the rules below |
| `--effort` | per model; a model ID that carries its effort takes none |
| `--mode` | `accept-edits` \| `auto` \| `plan` |
| `--output-format` | `text` (default) \| `json` \| `stream-json` |
| `-c`, `--continue` | continue the most recent conversation |
| `--conversation <id>` | resume by ID (`conversation_id` from json output) |
| `--add-dir <dir>` | add a directory to the workspace (repeatable) |
| `-i`, `--prompt-interactive` | first prompt, then stay interactive -- not for scripts |
| `--disable-slash-commands` | stop `/` expansion in print mode |
| `--print-timeout <dur>` | `0` waits for completion (default) |
| `--json-schema <str\|path>` | enforce structured output |

## `--model` × `--effort`

The two are one setting: the model ID carries the effort as a suffix (`gemini-4-neon-low`), or `--effort` supplies it,
never both. An unknown model fails with `"status":"ERROR"` and the list of the models there are, nothing spent.

## Mechanics

**`-p` takes the next argument as the prompt.** `agy -p --model x "prompt"` uses `--model` as the prompt. Put the
prompt directly after `-p`, or attach it: `-p="prompt"`.

**No stdin: a pipe is silently discarded.** `cat f | agy -p "…"` does not work; `agy` then tries to run a shell
command to find the input. Bare `agy -p` with no prompt prints help and exits `0`. Inline the file instead.

## Passing a file

**Inline it**: no tool call, ~12k input tokens.

```bash
agy --model gemini-4-neon-low --output-format json -p="$(cat notes.md)

Summarise the above in three bullets."
```

**Give it the path**: `agy` reads it itself, ~25k input tokens for the same file, the read being a tool call.

```bash
agy --model gemini-4-neon-low --output-format json \
  -p="Read /abs/path/notes.md and summarise it in three bullets."
```

An absolute path needs no further flag; `--add-dir <dir>` puts a directory in the workspace for several files. In a
direct call, inline one known file and give the path for several; through the wrapper, inline every file.

## Chaining with `-c`

```bash
agy -p "Write a python function computing fibonacci numbers" --model gemini-4-neon-low
agy -c -p "Now rewrite it using memoization"
```

- `--model` and `--effort` need not be repeated; `-c --model <other>` switches the model and keeps the context.
- The full history is re-sent every turn, about +13k input tokens per turn with no cache: two or three turns, not
  twenty.

## Output

```json
{"conversation_id":"…","status":"SUCCESS","response":"…","duration_seconds":1.40,
 "num_turns":1,"usage":{"input_tokens":12255,"output_tokens":13,"thinking_tokens":12,
 "cache_read_tokens":0,"total_tokens":12268}}
```

`stream-json` emits NDJSON events (`{"event":"init",…}` first); `--input-format stream-json` requires
`--output-format stream-json`. An unknown `--output-format` falls back to `text` silently.

## Never trust the exit code alone

| Condition | Exit | What you get |
| --- | ---: | --- |
| invalid `--model` / `--effort` | `1` | `"status":"ERROR"`, `usage` all zero, nothing spent |
| `-p` together with `-i` | **`0`** | `error: … are mutually exclusive`, no turn run |
| unknown `--output-format` | `0` | silently `text` |
| unknown `--conversation <id>` | `0` | `"…not found"`, then a **new** conversation, `status` SUCCESS |
| a tool needed permission | `0` | `status` SUCCESS, `"response":""`, `denied_actions` block |

Check `status == "SUCCESS"` **and** `response` non-empty **and** no `denied_actions`.

## Cost

Every call carries 12k to 22k input tokens of CLI context before the prompt: batch questions into one call. The
quota is one pool across models on a rolling 5-hour refresh, readable only inside interactive `agy` (`/usage`); on a
quota failure wait for the window, since a retry pays the same input and fails again.

## Rules

- No `--dangerously-skip-permissions`: `agy` answers questions, it does not edit the tree.
- Its answer is input, not evidence.
- About 20 s for a first call; run anything larger in the background.
