/**
 * Turning capture times into a rename plan.
 *
 * Ported from `allocate_names` in legacy/rename-by-date/lib/rename-by-date.pl, with
 * one change of purpose: that tool COPIES a card into a fresh event folder,
 * this one renames IN PLACE. The naming rules are identical on purpose — a
 * folder processed by either tool must be indistinguishable — but in-place work
 * has failure modes an import does not, and those are what most of the comments
 * below are about.
 *
 * Pure: no fs, no exiftool. The two impure inputs — what is already in a target
 * directory, and the bytes behind a colliding file — are injected.
 */

import type {
  RenameAction,
  RenameCompanionKind,
  RenamePlan,
  RenamePlanEntry,
} from '@photo-culler/types';
import {
  nameFromTags,
  splitBasename,
  targetExtension,
  validateComponent,
  type BwfTags,
  type StampTag,
  type TimestampTags,
} from './naming';
import { isAudioFile, isMediaFile, isVideoFile } from './media';

export type { RenameAction, RenameCompanionKind, RenamePlan, RenamePlanEntry };

/** One file the caller wants renamed, with the tags exiftool read for it. */
export interface RenameSource {
  /** Absolute path as it is now. */
  path: string;
  /** Absolute directory it sits in — always `dirname(path)`. */
  folder: string;
  /** Basename as it is now. */
  name: string;
  /** Raw timestamp tag values. An empty object is legal and means "no date". */
  tags: TimestampTags & BwfTags;
}

export interface PlanRenamesOptions {
  /**
   * Move files out of subfolders of a `DCIM` directory into that directory.
   *
   * The ONLY structural change this module is allowed to make. Everything else
   * stays exactly where it is — a rename is not a reorganisation.
   */
  consolidateDcim: boolean;
  /**
   * Everything currently in a directory, as `lowercased basename -> absolute
   * path`.
   *
   * Must be the FULL listing, not just the media files, for two independent
   * reasons: a sidecar or a stray `.DS_Store` occupies a name just as
   * effectively as a photo does, and the companion pass below reads this same
   * listing to find the RAW and the XMP that have to travel with the JPEG.
   *
   * A directory the caller did not list is treated as empty, which is correct
   * only for a directory that does not exist yet.
   */
  listing: ReadonlyMap<string, ReadonlyMap<string, string>>;
  /**
   * Short, stable digest of a file's identity — the Perl uses MD5 of the size
   * plus the first 64 kB. Called ONLY on a name collision, which is rare, so
   * its cost does not sit on the main path.
   */
  contentKey: (path: string) => Promise<string>;
  /**
   * Carry stem-paired files the app cannot see — the RAW, the XMP sidecar, the
   * AppleDouble twin — along with the photo they belong to. Default true.
   *
   * Turning this off is data loss with extra steps: see RenameCompanionKind.
   */
  companions?: boolean;
  /**
   * Refuse a target path longer than this many characters.
   *
   * Windows stops at MAX_PATH = 260 unless long paths are enabled, and Node 20+
   * does not auto-prefix `\\?\`. The generated stem is 23 characters plus the
   * extension, which is usually LONGER than the camera name it replaces
   * (`P1000123.JPG` is 12), so a deep tree that works today can be pushed over
   * the limit by the rename. The caller should also leave room for the
   * thumbnail cache path, which adds `\.photo-culler-thumbs\` and
   * `.thumb.webp` — 32 characters — on top; the failure otherwise surfaces as
   * "thumbnails stopped working", not as "that name was too long".
   *
   * Omitted means no limit, which is right on macOS and Linux.
   */
  maxTargetPathLength?: number;
}

/**
 * The directory a file should end up in.
 *
 * Returns the OUTERMOST ancestor named `DCIM` when there is one, so a whole
 * card collapses into a single folder in one pass rather than needing one pass
 * per nesting level. Matching is case-insensitive because a card formatted by
 * one camera writes `DCIM` and by another `dcim`, and whole-segment only, so
 * `MYDCIM` and `DCIMX` are ordinary folders.
 *
 * Returns `folder` unchanged when no `DCIM` ancestor exists — which is the
 * common case and the one that makes "do not touch the folder structure" true.
 */
export function consolidationTarget(folder: string): string {
  const m = /^(.*?[\\/]dcim)(?=[\\/]|$)/i.exec(folder);
  return m ? m[1]! : folder;
}

const EMPTY_LISTING: ReadonlyMap<string, string> = new Map();

/** The stamp a member contributed, or null when its file carries no date. */
interface MemberStamp {
  name: string;
  epoch: number;
  ms: number;
  tag: StampTag;
}

interface Member {
  source: RenameSource;
  ext: string;
  /** `' MIX'` for a track of a take, put between the base name and the extension; else empty. */
  label: string;
  stamp: MemberStamp | null;
}

/** Members of one group, which must all end up sharing a base name. */
interface Group {
  key: string;
  stem: string;
  srcFolder: string;
  targetFolder: string;
  members: Member[];
  /**
   * The stems whose companions travel with this group, each with the label its name takes: the
   * group's own stem with none, and a take's track stems (`261114_0050_MIX`) with their track.
   */
  stems: { stem: string; label: string }[];
}

/* -------------------------------------------------------------------- takes -- */

/**
 * A take's track as this planner NAMES it: `<stamp>[~hash] <track>`. Recognised first, so that a
 * second rename over an imported event finds its takes again instead of stripping their labels.
 * Only the exact generated stem qualifies: a plain `2026-11-14 20-45-02-952.wav` has no space after
 * its stamp and is no track.
 */
const NAMED_TRACK = /^(\d{4}-\d\d-\d\d \d\d-\d\d-\d\d-\d{3}(?:~[0-9a-f]{4})?) (\S.*)$/;

/** `<take>_<track>` as a recorder writes it: the X8's `261114_0050_MIX`, a Zoom's `ZOOM0001_LR`. */
const CARD_TRACK = /^(.+)_([^_]+)$/;

/**
 * A file stem split into the take, the separator and the track, by the name alone; null when it
 * has neither form.
 */
export function splitTake(stem: string): { take: string; sep: string; track: string } | null {
  const named = NAMED_TRACK.exec(stem);
  if (named) return { take: named[1]!, sep: ' ', track: named[2]! };
  const card = CARD_TRACK.exec(stem);
  return card ? { take: card[1]!, sep: '_', track: card[2]! } : null;
}

/**
 * A GoPro clip's proxy stem: HERO6 and later name a clip `GX010187.MP4` (`GH…` for H.264), its
 * thumbnail `GX010187.THM` — a companion by stem like any — and its low-resolution proxy
 * `GL010187.LRV`, under ANOTHER stem. Null for any other stem. The proxy travels with its clip and
 * takes its name, as a DJI clip's `.LRF` does by its own stem.
 */
export function proxyStem(stem: string): string | null {
  const m = /^(g)([hx])(\d{6})$/i.exec(stem);
  if (!m) return null;
  return `${m[1]}${m[2] === m[2]!.toLowerCase() ? 'l' : 'L'}${m[3]}`;
}

interface TakeTrack {
  take: string;
  sep: string;
  track: string;
}

/**
 * The audio files that are tracks of one take, by path: a recorder writes one file per track pair
 * and names them `<take>_<track>` — the TASCAM X8 `261114_0050_MIX.wav` and `261114_0050_3-4.wav`
 * beside `261114_0050.bin`. They must travel and be named together, as a RAW with its JPEG.
 *
 * A take is only recognised where the name alone cannot mislead: audio files of one folder sharing
 * the `<take>` prefix AND the very same start, and either two of them or a file of the take's own
 * stem beside them that is no medium (the X8's `.bin`). A dictaphone's `Rec_1.wav` and `Rec_2.wav`
 * are two recordings at two times, a lone `Voice_001.mp3` keeps the name any file would get, and a
 * photo `IMG_1.JPG` beside a voice memo `IMG_1_memo.wav` makes no take of it.
 *
 * `sameStart` is off for a move, which has no tags and changes no name: there the take only
 * decides what travels together, and each file keeps its own name exactly.
 */
function findTakes(
  sources: readonly RenameSource[],
  listing: ReadonlyMap<string, ReadonlyMap<string, string>>,
  sameStart: boolean,
): Map<string, TakeTrack> {
  const planned = new Set(sources.map((s) => s.path.toLowerCase()));
  const byTake = new Map<string, ({ source: RenameSource } & TakeTrack)[]>();
  for (const source of sources) {
    if (!isAudioFile(source.name)) continue;
    const parts = splitTake(splitBasename(source.name).stem);
    if (!parts) continue;
    const key = `${source.folder}\u0000${parts.take}`;
    byTake.set(key, [...(byTake.get(key) ?? []), { source, ...parts }]);
  }

  const takes = new Map<string, TakeTrack>();
  for (const tracks of byTake.values()) {
    const { take, source: first } = tracks[0]!;
    if (sameStart) {
      const start = nameFromTags(first.tags)?.stamp.name;
      if (!start || tracks.some((t) => nameFromTags(t.source.tags)?.stamp.name !== start)) continue;
    }
    // A file of the take's own stem that is neither planned nor a medium: the X8's `.bin`. A clip
    // `ZOOM0001.MOV` beside `ZOOM0001_LR.WAV` is media in its own right and makes no take.
    const prefix = take.toLowerCase() + '.';
    const ownFile = [...(listing.get(first.folder) ?? [])].some(
      ([name, path]) =>
        name.startsWith(prefix) && !planned.has(path.toLowerCase()) && !isMediaFile(name),
    );
    // A move has no start to compare, so there only the take's own file proves a take: a
    // dictaphone's `Rec_1.wav` and `Rec_2.wav` move as the two files they are.
    if (!ownFile && (tracks.length < 2 || !sameStart)) continue;
    for (const t of tracks) takes.set(t.source.path, { take: t.take, sep: t.sep, track: t.track });
  }
  return takes;
}

/**
 * Compute the full plan without touching anything.
 *
 * ## The property that makes execution simple
 *
 * The namespace of each target directory is seeded with everything already in
 * it, and a name is NEVER released — not even when the file holding it is
 * itself about to move away. That costs an occasional unnecessary `~hash`
 * suffix in the rare case where two files swap names, and it buys the
 * invariant that:
 *
 *   > no entry's target path is ever equal to another entry's source path,
 *   > and no two entries share a target path.
 *
 * So there are no rename cycles, no file is ever overwritten, and the executor
 * is a plain loop rather than a two-phase temp-name dance. `assertNoOverlap`
 * checks it rather than trusting it, because the cost of being wrong is a
 * silently destroyed photo — `fs.rename` replaces its destination without a
 * word on every platform this ships to.
 *
 * ## Why collisions get a content hash and not a counter
 *
 * Straight from the Perl, and it applies here twice over. A counter is handed
 * out in directory-listing order, which is the filesystem's (name-ordered on
 * NTFS, hash-ordered on ext4), and it shifts when a file is deleted — so a
 * photo inherits the position, and in this app the CULL VERDICT, of another.
 * A content hash is a pure function of the bytes.
 */
export async function planRenames(
  sources: readonly RenameSource[],
  options: PlanRenamesOptions,
): Promise<RenamePlan> {
  return planCaptureNames(
    sources,
    (source) => (options.consolidateDcim ? consolidationTarget(source.folder) : source.folder),
    options,
  );
}

/**
 * Capture-time names in whatever folder `folderFor` gives each file.
 *
 * The import's plan: the same ladder, namespace, suffix and companion pass as `planRenames`, with
 * the target an event folder instead of the file's own. One allocator, so a file comes out of an
 * import named exactly as an in-place rename would have named it.
 */
export async function planCaptureNames(
  sources: readonly RenameSource[],
  folderFor: (source: RenameSource) => string,
  options: Omit<PlanRenamesOptions, 'consolidateDcim'>,
  perMemberDuplicates = false,
): Promise<RenamePlan> {
  return planWith(
    sources,
    { ...options, consolidateDcim: false },
    {
      folderFor,
      nameFor: timestampNamer,
      perMemberDuplicates,
      takes: 'named',
    },
  );
}

/**
 * Move files into `targetFolder`, keeping every STEM.
 *
 * Shares everything below the name with `planRenames` — the namespace
 * allocation, the collision suffix, the companion pass, the post-condition —
 * because those are the parts that make either operation safe, and a second
 * copy of them is a second thing to get wrong. The ONLY difference is where the
 * base name comes from: the clock, or the file's own stem.
 *
 * The stem, not the whole basename: `targetExtension` applies here too, because
 * it lives in `planWith` above the split. So `IMG_1.JPG` arrives as
 * `IMG_1.jpg`, and a file ALREADY in `targetFolder` comes out 'unchanged' only
 * once its extension is already lower case — otherwise it is a case-only
 * rename, and dropping a mixed selection onto the folder half of it lives in
 * moves that half and quietly fixes the other half's extension.
 */
export async function planMoves(
  sources: readonly RenameSource[],
  targetFolder: string,
  options: Omit<PlanRenamesOptions, 'consolidateDcim'>,
): Promise<RenamePlan> {
  return planWith(
    sources,
    { ...options, consolidateDcim: false },
    {
      folderFor: () => targetFolder,
      // A move renames nothing, so the group's own stem IS the base name. It is
      // still routed through the group rather than taken per file, because that
      // is what keeps a RAW and its JPEG on one suffix when the target folder
      // already holds their name.
      nameFor: (group) => ({ base: group.stem, tag: null }),
      takes: 'kept',
    },
  );
}

/** How one flavour of plan decides where a group goes and what it is called. */
interface PlanStrategy {
  folderFor: (source: RenameSource) => string;
  nameFor: (group: Group) => { base: string; tag: string | null } | null;
  /**
   * Whether a group with a duplicate leaves alone only the members whose OWN name is held by the
   * same content, and plans the rest under the shared base name.
   *
   * Off for a rename and a move: in place, a JPEG whose twin already holds its name stays where it
   * is, and its RAW stays beside it, so the pair on disk does not come apart. On for an import,
   * which copies into a fresh folder: there "the JPEG is there" says nothing about the RAW, and
   * reporting the RAW as there too would leave it on the card (the second of the two gaps in
   * legacy/rename-by-date that `docs/nightvault-plan.md` P1 names).
   */
  perMemberDuplicates?: boolean;
  /**
   * How the tracks of a take are found (`findTakes`) and labelled: `'named'` for every plan that
   * names by capture time — one start, the track after a space, `<stamp> MIX.wav` —, `'kept'` for
   * a move, which keeps each file's name as it is and only carries the take together.
   */
  takes: 'named' | 'kept';
}

/** The timestamp ladder, as a namer. Null means no member carried a date. */
function timestampNamer(group: Group): { base: string; tag: string | null } | null {
  const dated = group.members
    .filter((m): m is Member & { stamp: MemberStamp } => m.stamp !== null)
    .sort((a, b) => a.stamp.epoch - b.stamp.epoch || b.stamp.ms - a.stamp.ms);
  if (dated.length === 0) return null;
  return { base: dated[0]!.stamp.name, tag: dated[0]!.stamp.tag };
}

async function planWith(
  sources: readonly RenameSource[],
  options: PlanRenamesOptions,
  strategy: PlanStrategy,
): Promise<RenamePlan> {
  const { listing, contentKey, companions = true, maxTargetPathLength } = options;

  const entries: RenamePlanEntry[] = [];
  const groups = new Map<string, Group>();
  const sourcePaths = new Set(sources.map((s) => s.path.toLowerCase()));
  const takes = findTakes(sources, listing, strategy.takes === 'named');

  // --- 1. Bucket by (source folder, stem) ------------------------------------
  // A shot's RAW and JPEG must get the same base name AND the same suffix, or
  // the .RW2 would later point at a different photo than the .JPG beside it.
  // Grouping on the SOURCE folder is what keeps two cards' `P1000001` apart
  // even when consolidation is about to land them in one directory.
  //
  // Grouping happens BEFORE the date lookup, which is where this diverges from
  // the Perl: that tool splits dated from undated first, so a RAW whose date
  // exiftool could not read would be left behind while its JPEG was renamed —
  // the exact outcome the grouping exists to prevent. Here one dated member is
  // enough to name the whole group, and only a group where NO member carries a
  // date comes out as 'no-date'.
  for (const source of sources) {
    const targetFolder = strategy.folderFor(source);
    const found = nameFromTags(source.tags);
    const split = splitBasename(source.name);
    const { ext } = split;
    // A track of a take joins the take's group under the take's stem and keeps its track as a
    // label: `261114_0050_MIX.wav` → `<stamp> MIX.wav`, beside `<stamp>.bin`; a move keeps the
    // separator the name has, so it renames nothing.
    const inTake = takes.get(source.path);
    const stem = inTake?.take ?? split.stem;
    const label = !inTake ? '' : (strategy.takes === 'named' ? ' ' : inTake.sep) + inTake.track;
    // The TARGET folder is part of the key: an import sends a photo and a voice memo of one stem
    // (`IMG_1.JPG`, `IMG_1.WAV`) to DCIM and Audio, and one group has one target folder.
    const key = `${source.folder}\u0000${stem}\u0000${targetFolder}`;
    const group =
      groups.get(key) ??
      ({
        key,
        stem,
        srcFolder: source.folder,
        targetFolder,
        members: [],
        stems: [{ stem, label: '' }],
      } as Group);
    if (inTake) group.stems.push({ stem: split.stem, label });
    // A move keeps every name, and a proxy cannot keep its own beside the clip's: it stays behind.
    const proxy =
      strategy.takes === 'named' && isVideoFile(source.name) ? proxyStem(split.stem) : null;
    if (proxy && !group.stems.some((s) => s.stem === proxy)) {
      group.stems.push({ stem: proxy, label: '' });
    }
    group.members.push({
      source,
      label,
      // Lower-cased HERE, once, because every target name downstream is built
      // from `member.ext` — the collision candidate and the allocated name
      // both — and the two must not be able to disagree. The collision lookup
      // is unaffected either way: `ns` is keyed lower case.
      ext: targetExtension(ext),
      stamp: found
        ? { name: found.stamp.name, epoch: found.stamp.epoch, ms: found.stamp.ms, tag: found.tag }
        : null,
    });
    groups.set(key, group);
  }

  // Longest-stem-wins, per folder, so `IMG_1.2.xmp` attaches to the source
  // whose stem is `IMG_1.2` rather than to the one whose stem is `IMG_1`.
  const stemsByFolder = new Map<string, string[]>();
  for (const group of groups.values()) {
    const list = stemsByFolder.get(group.srcFolder) ?? [];
    list.push(...group.stems.map((s) => s.stem));
    stemsByFolder.set(group.srcFolder, list);
  }
  for (const list of stemsByFolder.values()) list.sort((a, b) => b.length - a.length);

  // --- 2. Seed each target directory's namespace -----------------------------
  const taken = new Map<string, Map<string, string>>();
  const namespaceFor = (folder: string): Map<string, string> => {
    let ns = taken.get(folder);
    if (!ns) {
      ns = new Map(listing.get(folder) ?? EMPTY_LISTING);
      taken.set(folder, ns);
    }
    return ns;
  };

  /**
   * The groups that own each stem of a folder. Two groups can own one stem — a photo and a voice
   * memo of one stem bound for DCIM and Audio, or a take's track stem that is also a photo's whole
   * stem — and a companion of that stem must travel ONCE, with the right file (`companionOwner`).
   * An index rather than a pass over every group's companions, which cost a re-run over a named
   * JPEG+RAW folder minutes: only a stem with rivals is ever settled. Keyed by the stem as
   * written, because `companionsOf` matches it case-sensitively: `IMG_1` and `img_1` are no rivals.
   */
  const stemOwners = new Map<string, Group[]>();
  for (const key of [...groups.keys()].sort()) {
    const group = groups.get(key)!;
    for (const { stem } of group.stems) {
      const at = `${group.srcFolder}\u0000${stem}`;
      stemOwners.set(at, [...(stemOwners.get(at) ?? []), group]);
    }
  }

  // --- 3. Allocate, group by group ------------------------------------------
  // Sorted so the plan is a pure function of its inputs: two runs over the same
  // directory must produce the same suffixes, or a retry after a failure would
  // rename half the folder differently.
  for (const key of [...groups.keys()].sort()) {
    const group = groups.get(key)!;
    const ns = namespaceFor(group.targetFolder);

    // For a rename: earliest wins, and within one second the LARGEST fraction —
    // the Perl's rule, kept verbatim so both tools pick the same member of a
    // pair. For a move: the group's own stem, unchanged.
    const named = strategy.nameFor(group);

    if (named === null) {
      for (const member of group.members) {
        entries.push(
          leaveAlone(member.source, 'no-date', 'kein brauchbarer Zeitstempel in der Datei'),
        );
      }
      continue;
    }

    const base = named.base;
    const groupTag = named.tag;
    /**
     * The photo a companion is said to belong to: the member that named the
     * group where one did, and otherwise simply the first — a move has no
     * ranking among its members.
     */
    const primary =
      group.members.find((m) => m.stamp?.name === base)?.source.path ??
      group.members[0]!.source.path;

    // Does any member collide? If one does they ALL take the same suffix, so
    // the pair does not come apart.
    let suffix = '';
    let duplicateOf: string | null = null;
    /** Each member whose own name is held by the same content, with that holder. */
    const duplicates = new Map<Member, string>();

    for (const member of group.members) {
      const candidate = memberName(base, member);
      const holder = ns.get(candidate.toLowerCase());
      if (!holder) continue;
      if (holder === member.source.path) continue; // already sits there

      const [holderKey, memberKey] = await Promise.all([
        contentKey(holder),
        contentKey(member.source.path),
      ]);
      if (holderKey === memberKey) {
        duplicateOf = holder;
        duplicates.set(member, holder);
        continue;
      }
      suffix = '~' + memberKey.slice(0, 4);
    }

    const stemName = base + suffix;
    let groupRenames = false;

    // An import's second run: a member whose SUFFIXED name is held by the same content is the
    // copy the first run made under that suffix. Left out, `allocate` finds the name taken and
    // reports it blocked — the first of the two gaps of legacy/rename-by-date
    // (rename-by-date.pl:462-466). The suffix is a pure function of the target's listing and the
    // card's bytes, so the second run computes the very name the first one wrote.
    if (suffix && strategy.perMemberDuplicates) {
      for (const member of group.members) {
        if (duplicates.has(member)) continue;
        const holder = ns.get(memberName(stemName, member).toLowerCase());
        if (!holder || holder === member.source.path) continue;
        const [holderKey, memberKey] = await Promise.all([
          contentKey(holder),
          contentKey(member.source.path),
        ]);
        if (holderKey === memberKey) duplicates.set(member, holder);
      }
    }

    for (const member of group.members) {
      const { source } = member;

      // For an import a member is there when its content holds either name, whatever the rest of
      // its group does: copying it again under the suffix would put a second copy beside the first.
      if (strategy.perMemberDuplicates ? duplicates.has(member) : duplicateOf && !suffix) {
        const holder = duplicates.get(member) ?? duplicateOf!;
        entries.push({
          ...leaveAlone(source, 'duplicate', `inhaltsgleich mit ${holder} — bleibt liegen`),
          duplicateOf: holder,
        });
        continue;
      }

      const entry = allocate(source, memberName(stemName, member), group.targetFolder, ns, {
        tag: groupTag,
        maxTargetPathLength,
      });
      entries.push(entry);
      if (entry.action === 'rename') groupRenames = true;
    }

    // --- 4. Whatever travels with the photo ---------------------------------
    // Only when something actually moved: a folder already correctly named must
    // not drag its sidecars through a no-op rename. Note that a case-only
    // rename DOES count as movement, and should — the sidecar's extension needs
    // the same treatment, or the pair comes out spelled two different ways.
    if (!companions || !groupRenames) continue;

    for (const found of companionsOf(group, listing, sourcePaths, stemsByFolder)) {
      const rivals = stemOwners.get(`${group.srcFolder}\u0000${found.stem}`) ?? [];
      if (rivals.length > 1 && companionOwner(rivals, found.name) !== group) continue;
      const entry = allocate(
        { path: found.path, folder: group.srcFolder, name: found.name, tags: {} },
        found.prefix + stemName + found.label + targetExtension(found.tail),
        group.targetFolder,
        ns,
        {
          tag: groupTag,
          companionOf: primary,
          companionKind: found.kind,
          maxTargetPathLength,
        },
      );
      entries.push(entry);
    }
  }

  // Back into the caller's order, so the preview lines up with the grid.
  // Companions have no place in that order and follow the photo they belong to.
  const order = new Map(sources.map((s, i) => [s.path, i]));
  const rank = (e: RenamePlanEntry): number =>
    order.get(e.companionOf ?? e.src) ?? Number.MAX_SAFE_INTEGER;
  entries.sort((a, b) => rank(a) - rank(b) || (a.companionOf ? 1 : 0) - (b.companionOf ? 1 : 0));

  assertNoOverlap(entries);

  const counts: Record<RenameAction, number> = {
    rename: 0,
    unchanged: 0,
    'no-date': 0,
    duplicate: 0,
    blocked: 0,
  };
  const touched = new Set<string>();
  for (const entry of entries) {
    counts[entry.action] += 1;
    if (entry.action === 'rename') {
      touched.add(entry.targetFolder);
      touched.add(entry.srcFolder);
    }
  }

  return { entries, counts, touchedFolders: [...touched] };
}

/* ---------------------------------------------------------------- internals -- */

/** A member's name under a base name: the base, its track label, its extension. */
function memberName(base: string, member: Member): string {
  return `${base}${member.label}${member.ext ? '.' + member.ext : ''}`;
}

/** An entry for a file that stays exactly where it is. */
function leaveAlone(source: RenameSource, action: RenameAction, reason: string): RenamePlanEntry {
  return {
    src: source.path,
    srcFolder: source.folder,
    srcName: source.name,
    targetFolder: source.folder,
    targetName: source.name,
    targetPath: source.path,
    action,
    tag: null,
    reason,
  };
}

interface AllocateExtras {
  tag: string | null;
  companionOf?: string;
  companionKind?: RenameCompanionKind;
  maxTargetPathLength?: number;
}

/**
 * Claim one target name, or explain why it cannot be claimed.
 *
 * Mutates `ns` on success — that is what stops the next group from claiming the
 * same name, and it is why this must run in a deterministic order.
 */
function allocate(
  source: RenameSource,
  targetName: string,
  targetFolder: string,
  ns: Map<string, string>,
  extras: AllocateExtras,
): RenamePlanEntry {
  const stay = (action: RenameAction, reason: string): RenamePlanEntry => ({
    ...leaveAlone(source, action, reason),
    companionOf: extras.companionOf,
    companionKind: extras.companionKind,
  });

  const invalid = validateComponent(targetName);
  if (invalid) return stay('blocked', `unzulässiger Dateiname (${invalid})`);

  const targetPath = joinPath(targetFolder, targetName);
  if (extras.maxTargetPathLength !== undefined && targetPath.length > extras.maxTargetPathLength) {
    return stay('blocked', `Zielpfad zu lang (${targetPath.length} Zeichen)`);
  }

  const holder = ns.get(targetName.toLowerCase());
  if (holder && holder !== source.path) {
    // Only reachable when the hash suffix itself collided, which needs two
    // files with the same capture time AND the same size AND the same first
    // 64 kB that are still not the same file. Report it rather than inventing
    // a second disambiguator nobody could predict.
    return stay('blocked', `Zielname ${targetName} ist schon vergeben`);
  }

  ns.set(targetName.toLowerCase(), targetPath);
  return {
    src: source.path,
    srcFolder: source.folder,
    srcName: source.name,
    targetFolder,
    targetName,
    targetPath,
    action: targetPath === source.path ? 'unchanged' : 'rename',
    tag: extras.tag,
    companionOf: extras.companionOf,
    companionKind: extras.companionKind,
  };
}

interface Companion {
  path: string;
  name: string;
  /** The stem of the group it matched: the group's own, or one of its tracks'. */
  stem: string;
  /** `'._'` for an AppleDouble twin, empty otherwise. Re-attached verbatim. */
  prefix: string;
  /**
   * Everything after the stem, e.g. `.ARW`, `.ARW.xmp` — nothing but extension,
   * which is why `targetExtension` may lower-case the whole of it.
   */
  tail: string;
  /** The track label of the stem it belongs to (`' MIX'`), empty for the group's own stem. */
  label: string;
  kind: RenameCompanionKind;
}

/**
 * Which of several groups owning one stem a companion travels with: the group of the member whose
 * whole name it carries (`IMG_1.JPG.xmp`); otherwise a group that is not all audio, since a photo's
 * XMP and THM are what a stem companion usually is; then the first, in allocation order.
 */
function companionOwner(rivals: readonly Group[], name: string): Group {
  const lower = name.toLowerCase().replace(/^\._/, '');
  const rank = (group: Group): number => {
    if (group.members.some((m) => lower.startsWith(m.source.name.toLowerCase() + '.'))) return 0;
    return group.members.every((m) => isAudioFile(m.source.name)) ? 2 : 1;
  };
  return rivals.reduce((best, g) => (rank(g) < rank(best) ? g : best));
}

/**
 * Files beside the photo that share its stem and must move with it.
 *
 * Three shapes, all matched on the stem plus a literal dot so that `IMG_1` does
 * not swallow `IMG_12.JPG`:
 *
 *   `IMG_1234.ARW`      -> stem         (the RAW, a .THM, an .LRV, an .AAE)
 *   `IMG_1234.ARW.xmp`  -> sidecar      (named after the whole filename)
 *   `._IMG_1234.JPG`    -> appledouble  (macOS resource fork on an exFAT card)
 *
 * Anything already in `sourcePaths` is skipped: it is a photo or video in its
 * own right and has its own entry. And a candidate is only offered to the group
 * with the LONGEST matching stem, so a sidecar cannot follow the wrong photo.
 */
function companionsOf(
  group: Group,
  listing: ReadonlyMap<string, ReadonlyMap<string, string>>,
  sourcePaths: ReadonlySet<string>,
  stemsByFolder: ReadonlyMap<string, readonly string[]>,
): Companion[] {
  const dir = listing.get(group.srcFolder);
  if (!dir) return [];

  const stems = stemsByFolder.get(group.srcFolder) ?? [];
  const found: Companion[] = [];

  for (const path of dir.values()) {
    if (sourcePaths.has(path.toLowerCase())) continue;

    const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
    const apple = name.startsWith('._');
    const bare = apple ? name.slice(2) : name;

    // Longest stem wins, and it has to be THIS group's: its own, or one of its tracks'.
    const owner = stems.find((s) => bare === s || bare.startsWith(s + '.'));
    const mine = group.stems.find((s) => s.stem === owner);
    if (!mine) continue;

    const tail = bare.slice(mine.stem.length);
    const kind: RenameCompanionKind = apple
      ? 'appledouble'
      : tail.indexOf('.', 1) === -1
        ? 'stem'
        : 'sidecar';

    found.push({
      path,
      name,
      stem: mine.stem,
      prefix: apple ? '._' : '',
      tail,
      label: mine.label,
      kind,
    });
  }

  // Sorted by name so the plan is a pure function of its inputs — a directory
  // listing's order is the filesystem's, and it differs between NTFS and ext4.
  found.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return found;
}

/**
 * The plan's safety post-condition, checked rather than assumed.
 *
 * Throws instead of returning an error, because every branch that could break
 * this is a bug in this file — there is no user input that reaches it. A
 * violation means a rename would land on top of a photo.
 */
function assertNoOverlap(entries: readonly RenamePlanEntry[]): void {
  const moving = entries.filter((e) => e.action === 'rename');

  /**
   * Lower-cased target path -> the source that claims it.
   *
   * A MAP rather than a set, and that is the whole of what makes a lower-cased
   * extension survivable. Comparison has to stay case-INSENSITIVE, because on
   * NTFS and exFAT two names differing only in case are one file and a rename
   * onto the other really would overwrite. But a file that is already correctly
   * named and only shouts its extension has a target that IS its own source
   * under that comparison — one file turning into itself, safe in any order and
   * carried out by `renameNoReplace`'s `caseOnly` branch. Only a target claimed
   * by a DIFFERENT source is a violation.
   *
   * With a set it was not distinguishable, so a single `2025-… .JPG` sitting in
   * the folder threw the whole plan away with "has a cycle" and the user got no
   * preview at all — on the second run over a library, which is exactly when
   * every file is already correctly named.
   */
  const targets = new Map<string, string>();

  for (const entry of moving) {
    const key = entry.targetPath.toLowerCase();
    if (targets.has(key)) {
      throw new Error(`rename plan is not injective: two files target ${entry.targetPath}`);
    }
    targets.set(key, entry.src);
  }

  /** Is some OTHER file's target sitting on this path? */
  const claimedByOther = (src: string): boolean => {
    const claimant = targets.get(src.toLowerCase());
    return claimant !== undefined && claimant !== src;
  };

  for (const entry of entries) {
    if (entry.action === 'rename') continue;
    if (claimedByOther(entry.src)) {
      throw new Error(`rename plan would overwrite a file it leaves in place: ${entry.src}`);
    }
  }
  for (const entry of moving) {
    if (claimedByOther(entry.src)) {
      throw new Error(`rename plan has a cycle through ${entry.src}`);
    }
  }
}

/** Join a directory and a basename with the separator the directory already uses. */
export function joinPath(folder: string, name: string): string {
  const sep = folder.includes('\\') && !folder.includes('/') ? '\\' : '/';
  return folder.replace(/[\\/]+$/, '') + sep + name;
}
