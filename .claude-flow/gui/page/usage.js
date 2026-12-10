// managed by the flow -- an update replaces this file
import { answer, panel, redraw, whenFree } from './overview.js';
import { ago, el, folderName, laneLabel, listWords, plural, runsShort, useIcon } from './shared.js';
import { fiveLineOf, lineOf, lineSource } from './usage-line.mjs';

const GIB = 1024 ** 3;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const one = (n) => (isNum(n) ? n.toLocaleString('en', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '–');
const gb = (bytes) => (isNum(bytes) ? `${one(bytes / GIB)} GB` : '–');
const wholeGb = (bytes) => (isNum(bytes) ? `${Math.round(bytes / GIB).toLocaleString('en')}` : '–');
const percent = (share) => Math.round(share * 100);
const millions = (tokens) => (isNum(tokens) ? `${Number((tokens / 1e6).toFixed(1)).toLocaleString('en')} M` : '–');
const millionsFixed = (tokens) => (isNum(tokens) ? (tokens / 1e6).toFixed(1) : '–');
const clampShare = (value) => Math.max(0, Math.min(100, Number(value) || 0));
const possessive = (name) => `${name}’s`;

export function duration(minutes) {
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  return days ? `${days} d ${hours} h` : hours ? `${hours} h ${rest} min` : `${rest} min`;
}

function resetAt(seconds, now = Date.now()) {
  if (!isNum(seconds)) return { clock: null, short: null, left: null };
  const d = new Date(seconds * 1000);
  const same = (a, b) => a.toDateString() === b.toDateString();
  const isToday = same(d, new Date(now));
  const isTomorrow = same(d, new Date(now + 864e5));
  const clock = isToday ? `today ${hm(d)}` : isTomorrow ? `tomorrow ${hm(d)}` : `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${hm(d)}`;
  const short = isToday ? hm(d) : isTomorrow ? `tomorrow ${hm(d)}` : `${DAYS[d.getDay()]} ${hm(d)}`;
  const minutes = Math.round((seconds * 1000 - now) / 60e3);
  return { clock, short, left: minutes <= 0 ? 'passed' : `in ${duration(minutes)}` };
}

function meter({ used, open = null, tick = null, tone = null, label, size = '' }) {
  return el(
    'span',
    { class: ['ovw-meter', size].filter(Boolean).join(' '), role: 'img', 'aria-label': label },
    el('span', { class: ['f', tone].filter(Boolean).join(' '), style: { width: `${clampShare(used)}%` } }),
    isNum(open) && open > 0 ? el('span', { class: 'o', style: { left: `${clampShare(used)}%`, width: `${clampShare(Math.min(open, 100 - clampShare(used)))}%` } }) : null,
    isNum(tick) ? el('span', { class: 'tk', style: { left: `${clampShare(tick)}%` } }) : null,
  );
}

const LIMIT_WORDS = { five_hour: 'five-hour limit reached', seven_day: 'week limit reached' };

function weekNumbers(usage) {
  const reading = usage.reading;
  const used = isNum(usage.rule?.used) ? usage.rule.used : isNum(reading?.week) ? reading.week * 100 : null;
  const open = isNum(usage.rule?.open) ? usage.rule.open : 0;
  const line = lineOf(usage);
  return { used, open, line, sum: (used ?? 0) + open };
}

export function accountAnswer(usage, now = Date.now()) {
  if (!usage) return { tone: 'unknown', answer: 'Reading…', summary: 'The usage is read once a minute.', short: 'Read once a minute.', chip: 'reading…' };
  if (usage.account === null) {
    return { tone: 'unknown', answer: 'Unknown · no account', summary: 'No Claude account is logged in on this machine.', short: 'no account', chip: 'no account' };
  }
  const reading = usage.reading;
  if (usage.account === undefined || !reading) {
    return {
      tone: 'unknown',
      answer: 'Unknown · usage not read',
      summary: 'The last reading failed; each lane checks again before it claims.',
      short: 'last reading failed',
      chip: 'not read',
    };
  }
  const week = weekNumbers(usage);
  const weekShown = percent(reading.week ?? 0);
  const barOf = (tone) => ({
    visual: () =>
      meter({
        used: week.used,
        open: week.open,
        tick: week.line,
        tone: tone === 'bad' || tone === 'attn' ? tone : null,
        label: `Account week: ${Math.round(week.used ?? 0)} % used, ${Math.round(week.open)} % held by open claims, reserve line at ${Math.round(week.line)} %`,
      }),
    visualKey: JSON.stringify([Math.round(week.used ?? 0), Math.round(week.open), Math.round(week.line), tone]),
  });
  if (usage.limit) {
    const tone = 'bad';
    const words = LIMIT_WORDS[usage.limit.type] ?? 'usage limit reached';
    const reset = resetAt(usage.limit.resetsAt, now);
    const waits = (usage.waits ?? []).map((one) => one.id).filter(Boolean);
    const waitWords = waits.length ? ` · ${listWords(waits)} wait${waits.length === 1 ? 's' : ''}` : '';
    return {
      tone,
      answer: `No · ${words}`,
      summary: reset.short ? ['Resets at ', { b: reset.short }, `, ${reset.left}${waitWords}`] : `The reset time is not known${waitWords}`,
      short: reset.short ? `resets at ${reset.short}` : 'reset not known',
      chip: words,
      ...barOf(tone),
    };
  }
  const stop = usage.rule?.stop;
  if (stop) {
    const tone = 'bad';
    const isWeek = stop.window === 'week';
    const reset = resetAt(isWeek ? reading.weekAt : reading.fiveAt, now);
    return {
      tone,
      answer: isWeek ? 'No · week at the reserve line' : 'No · five hours at the reserve line',
      summary: reset.clock ? `New claims wait for the reset: ${reset.clock}` : 'New claims wait for the reset',
      short: reset.short ? `until ${reset.short}` : 'until the reset',
      chip: 'at the reserve line',
      ...barOf(tone),
    };
  }
  if (usage.warn?.week) {
    const tone = 'attn';
    const used = Math.round(week.used ?? 0);
    const sum = Math.round(week.sum);
    return {
      tone,
      answer: 'Yes, near the reserve line',
      summary: ['Week ', { b: `${used} %` }, ' used, ', { b: `${sum} %` }, ' with open claims · reserve line at ', { b: `${Math.round(week.line)} %` }],
      short: `week ${used} %, ${sum} % with claims`,
      chip: 'near the reserve line',
      ...barOf(tone),
    };
  }
  if (usage.stale) {
    const tone = 'attn';
    const minutes = isNum(reading.t) ? Math.max(0, Math.floor((now - reading.t) / 60e3)) : null;
    const age = minutes === null ? 'old' : `${duration(minutes)} old`;
    return {
      tone,
      answer: `Yes · ${weekShown} % of the week used`,
      summary: `The reading is ${age}: the last run failed`,
      short: `reading ${age}`,
      chip: `${weekShown} % of week used`,
      ...barOf(tone),
    };
  }
  const five = isNum(reading.five) ? percent(reading.five) : null;
  return {
    tone: 'ok',
    answer: `Yes · ${weekShown} % of the week used`,
    summary: [five === null ? `5-hour window unknown${typeof reading.fiveUnknown === 'string' ? ` (${reading.fiveUnknown})` : ''}` : ['5-hour window ', { b: `${five} %` }, ' used'], ' · no new claims past ', { b: `${Math.round(week.line)} %` }, ' of the week'],
    short: five === null ? 'no new claims past the reserve line' : `5-hour window ${five} % used`,
    chip: `${weekShown} % of week used`,
    ...barOf('ok'),
  };
}

const TICKET_IN_BRANCH = /(?:^|\/)([a-z][a-z0-9]*)-(\d+)(?=-|$)/i;

function ticketOfBranch(state, branch) {
  const found = TICKET_IN_BRANCH.exec(String(branch ?? ''));
  if (!found) return null;
  const wanted = `${found[1]}-${found[2]}`.toLowerCase();
  return Object.keys(state?.tickets ?? {}).find((id) => id.toLowerCase() === wanted) ?? null;
}

export function sandboxName(state, item) {
  const tree = (state?.worktrees ?? []).find((one) => one.path === item.root);
  if (tree?.marker?.ticket) return tree.marker.ticket;
  const fromBranch = ticketOfBranch(state, tree?.branch);
  if (fromBranch) return fromBranch;
  if (item.root === state?.board?.root || tree?.main) return 'the main checkout';
  if (item.root === state?.masterRun?.path) return 'the master run';
  return folderName(state, item.root);
}

const FIRST_NAMES = ['the main checkout', 'the master run'];
const rankOf = (name) => (FIRST_NAMES.includes(name) ? FIRST_NAMES.indexOf(name) : FIRST_NAMES.length);

export function sandboxes(state) {
  const list = state?.resources?.instances?.list ?? [];
  const running = list.filter((one) => one.rootExists !== false && one.running > 0);
  const stopped = list.filter((one) => one.rootExists !== false && !(one.running > 0));
  const leftover = list.filter((one) => one.rootExists === false);
  const memory = running.reduce((sum, one) => sum + (isNum(one.memory) ? one.memory : 0), 0);
  return {
    running: running.map((one) => ({ name: sandboxName(state, one), memory: one.memory, parts: one.running })),
    stopped: stopped.map((one) => sandboxName(state, one)).sort((a, b) => rankOf(a) - rankOf(b)),
    leftover: leftover.length,
    memory,
  };
}

function warnedParts(res) {
  const warn = res.warn ?? {};
  const long = [];
  const short = [];
  if (warn.memory) {
    long.push([{ b: gb(res.memory?.available) }, ` of ${gb(res.memory?.total)} memory free`]);
    short.push(`${gb(res.memory?.available)} memory free`);
  }
  if (warn.swap) {
    long.push(['Swap ', { b: wholeGb(res.swap?.used) }, ` of ${wholeGb(res.swap?.total)} GB used`]);
    short.push(`swap ${wholeGb(res.swap?.used)} of ${wholeGb(res.swap?.total)} GB`);
  }
  if (warn.tmp) {
    long.push(['temp files ', { b: `${wholeGb(res.tmp?.used)} GB` }]);
    short.push(`temp files ${wholeGb(res.tmp?.used)} GB`);
  }
  return {
    long: long.flatMap((part, index) => (index ? [' · ', ...part] : part)),
    short: short.slice(-1)[0] ?? '',
  };
}

export function machineAnswer(state) {
  const res = state?.resources;
  if (!res) return { tone: 'unknown', answer: 'Not read yet', summary: 'Memory, CPU and disk are read every few seconds.', short: 'Read every few seconds.', chip: 'not read' };
  const short = runsShort(res);
  const free = gb(res.memory?.available);
  const boxes = sandboxes(state).running.length;
  const boxWords = plural(boxes, 'sandbox', 'sandboxes');
  const usedShare = res.memory?.total ? ((res.memory.total - res.memory.available) / res.memory.total) * 100 : 0;
  const tone = short.short ? 'attn' : 'ok';
  const bar = {
    visual: () => meter({ used: usedShare, tone: short.memory ? 'attn' : null, label: `Memory: ${Math.round(usedShare)} % in use` }),
    visualKey: JSON.stringify([Math.round(usedShare), short.memory]),
  };
  const load = res.load ?? {};
  if (short.memory) {
    const parts = warnedParts(res);
    return { tone, answer: `Tight · ${free} memory free`, summary: parts.long, short: parts.short, chip: `${free} memory free`, ...bar };
  }
  if (short.cpu) {
    const five = one(load.five);
    return {
      tone,
      answer: `Tight · CPU load ${five} of ${load.cores} cores`,
      summary: ['CPU load ', { b: five }, ` of ${load.cores} cores over 5 minutes · `, { b: String(boxes) }, ` ${boxes === 1 ? 'sandbox' : 'sandboxes'} running`],
      short: `CPU load ${five} of ${load.cores}`,
      chip: `CPU load ${five} of ${load.cores}`,
      ...bar,
    };
  }
  return {
    tone,
    answer: `Yes · ${free} memory free`,
    summary: [isNum(load.one) ? ['CPU ', { b: one(load.one) }, ` of ${load.cores} cores · `] : '', { b: String(boxes) }, ` ${boxes === 1 ? 'sandbox' : 'sandboxes'} running`],
    short: `${boxWords} running`,
    chip: `${free} memory free`,
    ...bar,
  };
}

function accountBody(state, now) {
  const usage = state?.usage;
  if (!usage) return [el('div', { class: 'ovw-blk' }, el('p', { class: 'ovw-note' }, 'The usage is read once a minute.'))];
  if (usage.account === null) return [el('div', { class: 'ovw-blk' }, el('p', { class: 'ovw-note' }, 'No Claude account is logged in on this machine.'))];
  const reading = usage.reading;
  const name = usage.account?.label ?? 'The account';
  const readAt = reading && isNum(reading.t) ? new Date(reading.t).toISOString() : null;
  const head = el('h4', {}, el('b', {}, name), readAt ? [' · read ', ago(readAt)] : ' · no reading');
  if (!reading) {
    return [el('div', { class: 'ovw-blk' }, head, el('p', { class: 'ovw-note' }, 'The last reading failed; each lane checks again before it claims.'))];
  }
  const week = weekNumbers(usage);
  const line = Math.round(week.line);
  const fiveLine = Math.round(fiveLineOf(usage));
  const source = lineSource(usage);
  const weekReset = resetAt(reading.weekAt, now);
  const fiveReset = resetAt(reading.fiveAt, now);
  const fiveUsed = isNum(reading.five) ? percent(reading.five) : null;
  const weekTone = usage.limit || usage.rule?.stop ? 'bad' : usage.warn?.week ? 'attn' : null;
  const used = Math.round(week.used ?? 0);
  const open = Math.round(week.open);
  const left = Math.max(0, Math.round(week.line - week.sum));
  const weekRow = el(
    'div',
    { class: 'ovw-mrow' },
    el('b', {}, 'Week'),
    el(
      'div',
      {},
      el(
        'div',
        { class: 'ovw-mline' },
        el('span', {}, el('b', {}, `${used} %`), ` used · ${open} % held by open claims · `, el('b', {}, `${left} %`), ' left before the reserve line'),
        el('span', { class: 'r' }, weekReset.clock ? `resets ${weekReset.clock} · ${weekReset.left}` : 'reset not known'),
      ),
      meter({ used: week.used, open: week.open, tick: week.line, tone: weekTone, size: 'tall', label: `Account week: ${used} % used, ${open} % held by open claims, reserve line at ${line} %` }),
      el(
        'p',
        { class: 'ovw-legend' },
        el('span', {}, el('span', { class: 'ovw-sw', 'aria-hidden': 'true' }), `used ${used} %`),
        el('span', {}, el('span', { class: 'ovw-sw hatch', 'aria-hidden': 'true' }), `held by open claims ${open} %`),
        el('span', {}, el('span', { class: 'ovw-sw tick', 'aria-hidden': 'true' }), `reserve line ${line} %${source ? ` (${source})` : ''}: no new claim past it`),
        usage.weekLine?.problem ? el('span', {}, usage.weekLine.problem) : null,
      ),
    ),
  );
  const fiveRow = el(
    'div',
    { class: 'ovw-mrow' },
    el('b', {}, '5 hours'),
    el(
      'div',
      {},
      el(
        'div',
        { class: 'ovw-mline' },
        fiveUsed === null
          ? el('span', {}, 'not read')
          : el('span', {}, el('b', {}, `${fiveUsed} %`), ' used · ', el('b', {}, `${Math.max(0, fiveLine - fiveUsed)} %`), ' left before the reserve line'),
        el('span', { class: 'r' }, fiveReset.clock ? `resets ${fiveReset.clock} · ${fiveReset.left}` : 'reset not known'),
      ),
      fiveUsed === null
        ? null
        : meter({
            used: fiveUsed,
            tick: fiveLine,
            tone: usage.limit?.type === 'five_hour' || usage.rule?.stop?.window === 'five hours' ? 'bad' : null,
            size: 'tall',
            label: `Account five hours: ${fiveUsed} % used, reserve line at ${fiveLine} %`,
          }),
      el('p', { class: 'ovw-legend' }, 'At 100 % every lane waits for the reset.'),
    ),
  );
  const claims = usage.claims ?? [];
  const setAside = usage.setAside ?? [];
  const leftWords = isNum(usage.remainder) && isNum(usage.cut)
    ? ` · ${millions(usage.remainder)} of ${millions(usage.cut)} weighted tokens left up to the week stop`
    : isNum(usage.remainder) && isNum(usage.total) ? ` · ${millions(usage.remainder)} of ${millions(usage.total)} weighted tokens left this week` : '';
  const table = claims.length
    ? el(
        'table',
        { class: 'ovw-claims' },
        el(
          'thead',
          {},
          el(
            'tr',
            {},
            el('th', { scope: 'col' }, 'Ticket'),
            el('th', { scope: 'col', class: 'hide-n' }, 'Size'),
            el('th', { scope: 'col' }, 'Lane'),
            el('th', { scope: 'col' }, 'Spent of its estimate'),
          ),
        ),
        el(
          'tbody',
          {},
          claims.map((claim) =>
            el(
              'tr',
              {},
              el('th', { scope: 'row' }, claim.id),
              el('td', { class: 'hide-n' }, claim.size ?? '–'),
              el('td', {}, laneLabel(state, claim.lane)),
              el('td', {}, isNum(claim.estimate) ? `${millionsFixed(claim.spent)} of ${millionsFixed(claim.estimate)} M` : `${millionsFixed(claim.spent)} M, no estimate`),
            ),
          ),
        ),
      )
    : el('p', { class: 'ovw-note' }, 'No open claims.');
  const aside = setAside.length
    ? el('p', { class: 'ovw-note' }, 'Not counted: ', setAside.map((claim, index) => [index ? ' · ' : '', el('b', {}, claim.id), claim.why ? ` (${claim.why})` : '']))
    : null;
  const SOURCES = { default: ' (the week’s start value)', stated: ' (the account’s stated value)' };
  const how =
    isNum(usage.total) && isNum(usage.remainder)
      ? el(
          'details',
          { class: 'ovw-more', dataset: { ovKey: 'account:how' } },
          el('summary', {}, 'How it is counted'),
          el(
            'p',
            {},
            isNum(usage.cut) && isNum(usage.weekLine?.line)
              ? `Left this week = ${millions(usage.total)}${SOURCES[usage.totalSource] ?? ''} × the week stop ${usage.weekLine.line} % = ${millions(usage.cut)} − ${millions(usage.open)} held by open claims − ${millions(usage.consumed)} used = ${millions(usage.remainder)} weighted tokens.`
              : `Left this week = ${millions(usage.total)}${SOURCES[usage.totalSource] ?? ''} − ${millions(usage.open)} held by open claims − ${millions(usage.consumed)} used = ${millions(usage.remainder)} weighted tokens.`,
          ),
        )
      : null;
  return [
    el('div', { class: 'ovw-blk' }, head, weekRow, fiveRow),
    el(
      'div',
      { class: 'ovw-blk' },
      el('h4', {}, el('b', {}, 'Open claims'), ` · ${plural(claims.length, 'ticket')}${leftWords}`),
      table,
      aside,
      el('p', { class: 'ovw-note' }, 'M = million weighted tokens. A lane skips a ticket whose estimate is larger than what is left up to the week stop; one started by hand still starts, with a warning. The reserve line stops every claim.'),
      how,
    ),
  ];
}

function tile({ label, value, of = null, used = null, note, warned = false, cls = null, extra = null }) {
  return el(
    'div',
    { class: ['ovw-tile', warned ? 'tone-attn' : null, cls].filter(Boolean).join(' ') },
    el('div', { class: 'l' }, label),
    el('div', { class: 'v' }, warned ? useIcon('attn') : null, value, of ? el('span', {}, of) : null),
    isNum(used) ? meter({ used, tone: warned ? 'attn' : null, size: 'thin', label: `${label}: ${Number(used.toFixed(1))} % in use` }) : null,
    extra,
    el('div', { class: 'n' }, note),
  );
}

const HOLDER_WORDS = [
  ['claude', 'Claude sessions'],
  ['caches', 'build and test caches'],
];

function tempNote(res) {
  const t = res.thresholds ?? {};
  const share = isNum(t.tmpShareOfMemory) ? t.tmpShareOfMemory : 0.25;
  const over = res.memory?.total ? gb(res.memory.total * share) : '–';
  const shareWords = share === 0.25 ? 'a quarter of the memory' : `${Math.round(share * 100)} % of the memory`;
  let note = `warns over ${over}, ${shareWords}`;
  const holders = res.tmp?.holders;
  if (res.warn?.tmp && holders) {
    const sizes = { claude: holders.claude, caches: (holders.compileCache ?? 0) + (holders.vitest ?? 0) };
    const listed = HOLDER_WORDS.filter(([key]) => isNum(sizes[key]) && sizes[key] > 0)
      .sort((a, b) => sizes[b[0]] - sizes[a[0]])
      .map(([key, words]) => `${words} ${gb(sizes[key])}`);
    if (listed.length) note += ` · most of it: ${listed.join(', ')}`;
  }
  return note;
}

function machineBody(state) {
  const res = state?.resources;
  if (!res) return [el('div', { class: 'ovw-blk full' }, el('p', { class: 'ovw-note' }, 'Memory, CPU and disk are read every few seconds.'))];
  const t = res.thresholds ?? {};
  const short = runsShort(res);
  const mem = res.memory;
  const swap = res.swap;
  const tmp = res.tmp;
  const load = res.load;
  const disk = res.disk;
  const boxes = sandboxes(state);
  const share = (part, whole) => (isNum(part) && isNum(whole) && whole > 0 ? (part / whole) * 100 : null);
  const tiles = [
    tile({
      label: 'Memory free',
      value: gb(mem?.available),
      of: mem ? `of ${gb(mem.total)}` : null,
      used: mem ? share(mem.total - mem.available, mem.total) : null,
      note: `warns under ${isNum(t.memoryAvailableGb) ? t.memoryAvailableGb : 10} GB free`,
      warned: Boolean(res.warn?.memory),
    }),
    tile({
      label: 'Swap used',
      value: gb(swap?.used),
      of: swap ? `of ${gb(swap.total)}` : null,
      used: swap ? share(swap.used, swap.total) : null,
      note: `warns at ${isNum(t.swapUsedShare) ? Math.round(t.swapUsedShare * 100) : 90} % used`,
      warned: Boolean(res.warn?.swap),
    }),
    tmp
      ? tile({
          label: 'Temp files in memory',
          value: gb(tmp.used),
          of: `of ${gb(tmp.total)}`,
          used: share(tmp.used, tmp.total),
          note: tempNote(res),
          warned: Boolean(res.warn?.tmp),
        })
      : null,
    tile({
      label: 'CPU load',
      value: load ? one(load.one) : '–',
      of: load ? `of ${load.cores} cores` : null,
      used: load ? share(load.one, load.cores) : null,
      note: load ? `warns at ${load.cores} over 5 minutes, one per core; now ${one(load.five)}` : 'not read',
      warned: short.cpu,
    }),
    tile({
      label: 'Disk free',
      value: gb(disk?.free),
      of: disk ? `of ${gb(disk.total)}` : null,
      used: disk ? share(disk.total - disk.free, disk.total) : null,
      note: 'the main checkout’s disk',
    }),
    tile({
      label: 'Sandboxes running',
      value: String(boxes.running.length),
      of: `· ${gb(boxes.memory)} memory`,
      cls: 'sb',
      extra: boxes.running.length
        ? el('div', { class: 'ovw-sbx' }, boxes.running.map((box) => el('span', { class: 'ovw-sbx-one' }, box.name, ' ', el('span', { class: 'n' }, gb(box.memory)))))
        : null,
      note: boxes.stopped.length ? `${boxes.stopped.length} stopped: ${listWords(boxes.stopped.map(possessive))}` : 'none stopped',
    }),
  ].filter(Boolean);
  const parts = [...new Set(boxes.running.map((box) => box.parts))];
  const partWords = !parts.length ? null : parts.length === 1 ? `each running one here has ${plural(parts[0], 'part')}` : `the running ones here have ${Math.min(...parts)} to ${Math.max(...parts)} parts`;
  const more = [
    `A sandbox is the running environment a ticket’s worktree is tried in${partWords ? `; ${partWords}` : ''}.`,
    load ? `CPU load over 1 and 15 minutes: ${one(load.one)} and ${one(load.fifteen)}.` : null,
    'Read every 15 s.',
    boxes.leftover ? `${plural(boxes.leftover, 'leftover sandbox', 'leftover sandboxes')}, ${boxes.leftover === 1 ? 'its folder is' : 'their folders are'} gone; Live removes ${boxes.leftover === 1 ? 'it' : 'them'}.` : null,
  ]
    .filter(Boolean)
    .join(' ');
  return [
    el(
      'div',
      { class: 'ovw-blk full' },
      el('div', { class: 'ovw-tiles' }, tiles),
      el('details', { class: 'ovw-more', dataset: { ovKey: 'machine:more' } }, el('summary', {}, 'More about this machine'), el('p', {}, more)),
    ),
  ];
}

const round1 = (value) => (isNum(value) ? Math.round(value * 10) / 10 : null);

function accountKey(state, now) {
  const usage = state?.usage;
  if (!usage) return 'none';
  return JSON.stringify([
    usage.account === undefined ? 'unread' : usage.account,
    usage.reading && [usage.reading.t, round1(usage.reading.week * 100), round1(usage.reading.five * 100), usage.reading.weekAt, usage.reading.fiveAt],
    usage.limit,
    usage.waits,
    usage.warn,
    usage.stale,
    usage.rule && [round1(usage.rule.used), round1(usage.rule.open), usage.rule.limit, usage.rule.stop?.window ?? null],
    [usage.total, usage.cut, usage.totalSource, usage.consumed, usage.open, usage.remainder],
    (usage.claims ?? []).map((c) => [c.id, c.size, c.lane, round1(c.estimate / 1e6), round1(c.spent / 1e6)]),
    (usage.setAside ?? []).map((c) => [c.id, c.why]),
    Math.floor(now / 60e3),
  ]);
}

function machineKey(state) {
  const res = state?.resources;
  if (!res) return 'none';
  const boxes = sandboxes(state);
  return JSON.stringify([
    res.warn,
    res.thresholds,
    res.memory && [gb(res.memory.available), gb(res.memory.total)],
    res.swap && [gb(res.swap.used), gb(res.swap.total)],
    res.tmp && [gb(res.tmp.used), gb(res.tmp.total), res.tmp.holders && [gb(res.tmp.holders.claude), gb((res.tmp.holders.compileCache ?? 0) + (res.tmp.holders.vitest ?? 0))]],
    res.load && [round1(res.load.one), round1(res.load.five), round1(res.load.fifteen), res.load.cores],
    res.disk && [gb(res.disk.free), gb(res.disk.total)],
    boxes.running.map((box) => [box.name, gb(box.memory), box.parts]),
    boxes.stopped,
    boxes.leftover,
  ]);
}

let state = null;
let accountShown = null;
let machineShown = null;

function draw() {
  const now = Date.now();
  answer('account', accountAnswer(state?.usage ?? null, now));
  answer('machine', machineAnswer(state));
  whenFree('panel:account', () => {
    const key = accountKey(state, now);
    if (key === accountShown) return;
    accountShown = key;
    const body = panel('account');
    redraw(body, () => body.replaceChildren(...accountBody(state, now)));
  });
  whenFree('panel:machine', () => {
    const key = machineKey(state);
    if (key === machineShown) return;
    machineShown = key;
    const body = panel('machine');
    redraw(body, () => body.replaceChildren(...machineBody(state)));
  });
}

draw();
document.addEventListener('board:state', (event) => {
  state = event.detail?.state ?? null;
  draw();
});
