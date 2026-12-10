#!/bin/sh
# managed by the flow -- an update replaces this file
# The shell prefix of a lane session (CLAUDE_CODE_SHELL_PREFIX): Claude Code runs every Bash, Monitor and hook command
# of the session through it. The lane copies it to .claude-flow/runtime/<lane>.<ticket>.lane-shell.sh when the pane
# opens. It refuses the command while the lane is paused, runs it under nice unless the ticket holds the merge slot,
# and exports the running lane count.
#
#   lane-shell.sh '<command>'
#
# @param $1  The command, run as `<shell> -c -- "$1"`. The shell is $CLAUDE_CODE_SHELL, else $SHELL when it is bash
#            or zsh, else bash, else /bin/sh.
# @env FLOW_QUEUE_GIT   The main checkout. Default: two folders above the copy in .claude-flow/runtime, three above
#                       the script in .claude-flow/scripts/lanes.
# @env FLOW_STATE       The runtime folder. Default: <main checkout>/.claude-flow/runtime.
# @env FLOW_LANE_NICE   The niceness, default 5; a value that is not a number means 5. Without `nice` on the machine
#                       the command runs as it is.
# @env FLOW_SLOT_LANE, FLOW_TICKET, FLOW_QUEUE_REF
#                       The merge slot is held, and the command runs at 0, when the first non-blank line of QUEUE at
#                       FLOW_QUEUE_REF (default refs/flow/coordination-seen, the machine's cached queue, read without
#                       network) names FLOW_SLOT_LANE with FLOW_TICKET or `-`, its third field starts as a date
#                       (YYYY-MM-DDT), and no ack= in it names another time than that third field.
# @env FLOW_LANE        Unless the slot is held, the mark <lane>.paused, .pause, .landing-paused or .landing-pause
#                       in the runtime folder refuses the command when its second line names FLOW_TICKET (a mark
#                       without a second line refuses nothing), and so does the rest mark <lane>.rest.json when its
#                       top-level "ticket" names it (lanes/lane-rest.mjs writes it through lib/typed.mjs, a key of
#                       the top level on a line of its own, indented by two spaces).
# @env FLOW_LANES_RUNNING
#                       Left alone when set. Otherwise exported as the count lanes/lane-count.mjs prints (live lane
#                       runners plus lanes starting, at least 1), found under FLOW_ROOT (default the main checkout);
#                       left unset when node or the script fails.
# @exit 75  The lane is paused; stderr says `lane paused -- wait for resume`. Otherwise the command's own status.

by=${FLOW_LANE_NICE:-5}
case $by in '' | *[!0-9]*) by=5 ;; esac
# the main checkout: two folders above the shell's copy in .claude-flow/runtime, three above its own place in .claude-flow/scripts/lanes
here=$(dirname "$0")
case $here in
  .claude-flow/runtime | */.claude-flow/runtime) up=../.. ;;
  *) up=../../.. ;;
esac
main=${FLOW_QUEUE_GIT:-$(cd "$here/$up" 2>/dev/null && pwd)}
state=${FLOW_STATE:-$main/.claude-flow/runtime}
ref=${FLOW_QUEUE_REF:-refs/flow/coordination-seen}
held=

if [ -n "$FLOW_SLOT_LANE" ] && [ -n "$FLOW_TICKET" ] && [ -n "$main" ]; then
  line=$(git -C "$main" cat-file -p "$ref:QUEUE" 2>/dev/null | grep -v '^[[:space:]]*$' 2>/dev/null | head -n 1)
  held=$(printf '%s\n' "$line" | awk -v lane="$FLOW_SLOT_LANE" -v ticket="$FLOW_TICKET" '
    $1 == lane && ($2 == ticket || $2 == "-") && $3 ~ /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T/ {
      for (i = 4; i <= NF; i++) if (index($i, "ack=") == 1 && substr($i, 5) != $3) exit
      print "yes"
    }' 2>/dev/null)
  [ "$held" = yes ] && by=0
fi

if [ "$held" != yes ] && [ -n "$FLOW_LANE" ] && [ -n "$main" ]; then
  for mark in "$state/$FLOW_LANE.paused" "$state/$FLOW_LANE.pause" "$state/$FLOW_LANE.rest.json" "$state/$FLOW_LANE.landing-paused" "$state/$FLOW_LANE.landing-pause"; do
    if [ -e "$mark" ]; then
      case $mark in
        *.json) paused_ticket=$(sed -n 's/^  "ticket": "\([^"]*\)",\{0,1\}$/\1/p' "$mark" 2>/dev/null | head -n 1) ;;
        *) paused_ticket=$(sed -n 2p "$mark" 2>/dev/null) ;;
      esac
      if [ -n "$paused_ticket" ] && [ "$paused_ticket" = "$FLOW_TICKET" ]; then
        echo 'lane paused -- wait for resume' >&2
        exit 75
      fi
    fi
  done
fi

if [ -z "$FLOW_LANES_RUNNING" ] && [ -n "$main" ]; then
  lanes=$(node "${FLOW_ROOT:-$main}/.claude-flow/scripts/lanes/lane-count.mjs" "$state" </dev/null 2>/dev/null)
  case $lanes in '' | *[!0-9]*) ;; *) export FLOW_LANES_RUNNING="$lanes" ;; esac
fi

shell=$CLAUDE_CODE_SHELL
if [ -z "$shell" ]; then
  case "$SHELL" in
    */bash | */zsh) shell=$SHELL ;;
    *) shell=$(command -v bash 2>/dev/null) ;;
  esac
fi
[ -n "$shell" ] || shell=/bin/sh

if [ "$by" != 0 ] && command -v nice >/dev/null 2>&1; then
  exec nice -n "$by" "$shell" -c -- "$1"
fi
exec "$shell" -c -- "$1"
