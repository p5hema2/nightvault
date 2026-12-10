---
description: Moves a topic of the running conversation into a Claude session of its own — writes its handover, starts the session in the tmux window `<project>-<name>` under Remote Control, and from then on points there instead of working the topic. Without a name it proposes the split and starts nothing. Use when the operator types `/flow:new-session [<name> [<what the topic covers>]]…` or asks to split the conversation.
argument-hint: '[<name> [<what the topic covers>]]…'
---
<!-- managed by the flow -- an update replaces this file -->

# Move a topic into a new session

The new session runs in the main checkout under Remote Control by the topic's name. It is no lane: it claims no
ticket, holds no merge slot and counts toward no lane limit.

## Without a name: propose, start nothing

Answer with one table of the topics this session carried: name, what belongs to it, what is open. Below the table, name the topic that stays here; the watcher's own work (lanes, deploys, status) stays. Then end the turn: only
the names the operator gives in their answer start, with what they say each covers.

## With names: hand over, then start

Each topic is a name and what it covers, one per line or separated by `;`. Each name runs up to the next; if unclear,
show the table and ask.

1. **Read the source.** `node .claude-flow/scripts/lanes/new-session.mjs source` prints this session's id, its
   transcript and the handovers folder, `.claude-flow/runtime/handovers/` of the main checkout.
2. **Save the working files.** Copy what a topic needs from the scratchpad to `<name>/` there.
3. **Write the handover** `<name>.md` there, one per topic, untracked, in English: goal, state, dated decisions in the
   operator's words, open points, absolute paths and links, binding rules, the transcript.

   **A credential never goes into a handover** or its saved folder: its key, never its value.
4. **Start them**, all in one call: `node .claude-flow/scripts/lanes/new-session.mjs start <name>…`.

   **Outside tmux** nothing starts and the script prints the command. Give it to the operator for a terminal of their
   own; never run it in your Bash tool, where an interactive `claude` would hang the call.

## After the start

Say in one line per topic its window and session name; the operator finds it in the Claude app under that name.

The topic is **moved, not copied**: a later message on it gets a pointer to its session and window, and this session
no longer works it, not a quick fix, not a lookup.

After a summary, `new-session.mjs moved` lists what went where.
