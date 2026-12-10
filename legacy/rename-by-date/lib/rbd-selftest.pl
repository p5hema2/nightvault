#!/usr/bin/env perl
#
# rbd-selftest.pl - settle every platform unknown before building the GUI.
#
# Usage:
#   perl rbd-selftest.pl [--dir PATH] [--picker] [--browser] [--timing]
#
#   --dir PATH   directory to use for write/space/timing probes (default: the
#                tool directory). Point this at your SD card.
#   --picker     actually open the native folder dialog (interactive)
#   --browser    actually launch the default browser at a loopback URL
#   --timing     time a -fast2 tag read over up to 64 files under --dir
#
# Windows:  win\exiftool_files\perl.exe rbd-selftest.pl --dir E:\DCIM
# macOS:    /usr/bin/perl rbd-selftest.pl --dir /Volumes/LUMIX/DCIM
#
# Exits 0 if no check FAILED (warnings are tolerated), 1 otherwise.

use strict;
use warnings;

# ---- allowed module intersection only (verified present on macOS system perl
# ---- AND in the bundled Strawberry Perl at win/exiftool_files/lib).
use File::Spec;
use File::Copy   qw(copy);
use Digest::MD5  qw(md5_hex);
use MIME::Base64 qw(encode_base64 decode_base64);
use Time::HiRes  qw(time);
use Encode       qw(encode decode);
use IO::Socket::INET;
use Socket       qw(inet_ntoa);
use Cwd          qw(abs_path);

my $IS_WIN = ($^O =~ /MSWin32|cygwin/i) ? 1 : 0;

# ---------------------------------------------------------------- harness ----
my ($pass, $warn, $fail) = (0, 0, 0);
my @failed;

sub say_ { print @_, "\n" }
sub head { my $n = 58 - length $_[0]; $n = 3 if $n < 1; say_ "", "== $_[0] ", "=" x $n }

sub ok    { $pass++; printf "  [ OK ]   %-34s %s\n", $_[0], (defined $_[1] ? $_[1] : '') }
sub wrn   { $warn++; printf "  [WARN]   %-34s %s\n", $_[0], (defined $_[1] ? $_[1] : '') }
sub bad   { $fail++; push @failed, $_[0];
            printf "  [FAIL]   %-34s %s\n", $_[0], (defined $_[1] ? $_[1] : '') }
sub info  {          printf "  [ -- ]   %-34s %s\n", $_[0], (defined $_[1] ? $_[1] : '') }

# check(name, sub) -- sub returns (verdict, detail); verdict: 1 ok, 0 fail, -1 warn
sub check {
    my ($name, $code) = @_;
    my @r = eval { $code->() };
    if ($@) { my $e = $@; $e =~ s/\s+$//; bad($name, "died: $e"); return }
    my ($v, $d) = @r;
    $v =  1 unless defined $v;
    if    ($v > 0)  { ok($name, $d) }
    elsif ($v == 0) { bad($name, $d) }
    else            { wrn($name, $d) }
}

# ---------------------------------------------------------------- options ----
my ($DIR, $DO_PICKER, $DO_BROWSER, $DO_TIMING) = (undef, 0, 0, 0);
# hand-rolled: Getopt::Long is NOT in the Windows bundle
while (@ARGV) {
    my $a = shift @ARGV;
    if    ($a eq '--dir')     { $DIR = shift @ARGV }
    elsif ($a eq '--picker')  { $DO_PICKER  = 1 }
    elsif ($a eq '--browser') { $DO_BROWSER = 1 }
    elsif ($a eq '--timing')  { $DO_TIMING  = 1 }
    elsif ($a eq '-h' or $a eq '--help') {
        open my $fh, '<', $0 or die; my $n = 0;
        while (<$fh>) { last if ++$n > 1 && !/^#/; print substr($_, 2) if /^#/ && $n > 1 }
        exit 0;
    }
    else { die "unknown option: $a\n" }
}

# The tool directory comes from $0 -- NEVER the cwd. '.' left @INC in perl 5.26,
# and a double-clicked .command runs with cwd = $HOME.
my ($vol, $selfdir, undef) = File::Spec->splitpath(abs_path($0));
my $TOOL = File::Spec->catpath($vol, $selfdir, '');
$TOOL =~ s{[\\/]+$}{};

# Projektwurzel suchen: das Verzeichnis mit mac/ oder win/. Das .pl liegt in
# lib/, die ExifTool-Bundles eine Ebene hoeher.
for my $i (0 .. 3) {
    last if -d File::Spec->catdir($TOOL, q{mac}) || -d File::Spec->catdir($TOOL, q{win});
    my $up = abs_path(File::Spec->catdir($TOOL, File::Spec->updir)) or last;
    last if $up eq $TOOL;
    $TOOL = $up;
}
$DIR = $TOOL unless defined $DIR && length $DIR;

say_ "rbd-selftest - platform probe for rename-by-date";
say_ "-" x 62;
info('os',        "$^O" . ($IS_WIN ? " (Windows)" : ""));
info('perl',      "$] at $^X");
info('tool dir',  $TOOL);
info('probe dir', $DIR);

# ================================================================= 1. @INC ==
head 'interpreter and @INC';

check '@INC has no relative entries', sub {
    my @rel = grep { !File::Spec->file_name_is_absolute($_) } @INC;
    return @rel ? (-1, "relative: @rel") : (1, scalar(@INC) . " entries, all absolute");
};

if ($IS_WIN) {
    check 'bundled lib is in @INC', sub {
        my @hit = grep { m{exiftool_files[\\/]lib}i } @INC;
        return @hit ? (1, $hit[0])
                    : (0, "NOT FOUND - add -I to the .bat (see fallback in notes)");
    };
    check 'PERL5LIB/PERL5OPT are clear', sub {
        my @dirty = grep { defined $ENV{$_} && length $ENV{$_} }
                    qw(PERL5LIB PERLLIB PERL5OPT PERL_UNICODE);
        return @dirty ? (-1, "set: @dirty - a foreign Perl install may poison \@INC")
                      : (1, 'clean');
    };
}

# =============================================================== 2. modules ==
head 'required modules (must be present on BOTH platforms)';

for my $m (qw(IO::Socket::INET Socket IO::Handle MIME::Base64 Digest::MD5
              Time::HiRes File::Copy File::Find File::Spec Cwd Encode)) {
    check "use $m", sub {
        eval "require $m; 1" ? (1, '') : (0, ($@ =~ /^(.{0,60})/s)[0]);
    };
}

head 'modules we must NOT depend on (absent in the Windows bundle)';
for my $m (qw(JSON::PP Getopt::Long HTTP::Tiny Term::ANSIColor Unicode::Normalize)) {
    my $have = eval "require $m; 1" ? 1 : 0;
    info("$m", $have ? "present here, but DO NOT USE (absent on Windows)" : "absent (as expected)");
}

if ($IS_WIN) {
    head 'Windows extras';
    check 'Win32::API loads', sub {
        eval { require Win32::API; 1 } ? (1, "v" . (Win32::API->VERSION // '?'))
                                       : (-1, "absent - use start-via-cmd fallback");
    };
    check 'Win32 loads', sub {
        eval { require Win32; 1 } ? (1, '') : (-1, 'absent');
    };
}

# ================================================================ 3. socket ==
head 'loopback socket (the GUI transport)';

my $PORT;
check 'bind 127.0.0.1:0', sub {
    my $s = IO::Socket::INET->new(LocalAddr => '127.0.0.1', LocalPort => 0,
                                  Proto => 'tcp', Listen => 64, ReuseAddr => 1)
        or return (0, "bind failed: $!");
    $PORT = $s->sockport;
    $main::LISTENER = $s;
    return (1, "port $PORT");
};

check 'self-connect over loopback', sub {
    return (0, 'no listener') unless $main::LISTENER;
    my $c = IO::Socket::INET->new(PeerAddr => '127.0.0.1', PeerPort => $PORT,
                                  Proto => 'tcp', Timeout => 5)
        or return (0, "connect failed: $!");
    my $a = $main::LISTENER->accept or return (0, 'accept failed');
    print $c "ping\n"; $c->flush;
    my $got = <$a>;
    close $a; close $c;
    return (defined $got && $got =~ /ping/) ? (1, 'round trip ok') : (0, 'no data');
};

check 'NOT reachable from the LAN IP', sub {
    # Resolve this host's own routable address without leaving the machine:
    # a UDP connect() to a public address just fills in the local sockaddr.
    my $u = IO::Socket::INET->new(PeerAddr => '198.51.100.1', PeerPort => 9,
                                  Proto => 'udp') or return (-1, 'cannot determine LAN IP');
    my $me = $u->sockhost; close $u;
    return (-1, 'no LAN IP') if !$me || $me eq '0.0.0.0' || $me =~ /^127\./;
    my $c = IO::Socket::INET->new(PeerAddr => $me, PeerPort => $PORT,
                                  Proto => 'tcp', Timeout => 3);
    if ($c) { close $c; return (0, "REACHABLE at $me:$PORT - bound too widely!") }
    return (1, "refused at $me:$PORT (correct)");
};

close $main::LISTENER if $main::LISTENER;

# =============================================================== 4. exiftool ==
head 'bundled ExifTool';

my $ET;
check 'locate bundled exiftool', sub {
    my @cand = $IS_WIN
        ? (File::Spec->catfile($TOOL, 'win', 'exiftool.exe'),
           File::Spec->catfile($TOOL, 'exiftool.exe'))
        : (File::Spec->catfile($TOOL, 'mac', 'exiftool'),
           File::Spec->catfile($TOOL, 'exiftool'));
    for my $c (@cand) { if (-f $c) { $ET = $c; return (1, $c) } }
    return (0, "not found beside this script: @cand");
};

check 'exiftool runs', sub {
    return (0, 'no exiftool') unless $ET;
    my $v = `"$ET" -ver 2>&1`; $v =~ s/\s+//g;
    return $v =~ /^\d+\.\d+$/ ? (1, "version $v") : (0, "unexpected: $v");
};

# The -charset filename=utf8 + -@ argfile route. This is how we feed paths to
# ExifTool: no shell quoting, no ANSI codepage loss, no 8191-char cmd limit.
# CRITICAL: argfile entries must be ABSOLUTE. A relative path starting with '-'
# is silently swallowed as an unknown option, and '-ver' would be EXECUTED.
check 'UTF-8 argfile with umlaut path', sub {
    return (0, 'no exiftool') unless $ET;
    my $d = File::Spec->catdir($DIR, ".rbd_selftest_$$");
    mkdir $d or return (-1, "cannot mkdir probe dir: $!");

    # Byte strings throughout. ExifTool emits UTF-8 and we compare UTF-8, so
    # nothing is ever decoded into a native string where the codepage could bite.
    my $nbytes = "Gr\xc3\xbc\xc3\x9fe \xc3\x96l.JPG";   # "Gruesse Oel.JPG"
    my $f      = "$d/$nbytes";

    # Use a REAL media file: ExifTool reports nothing useful for a stub .txt.
    my $seed;
    for my $c (glob("'$DIR'/*.JPG '$DIR'/*.jpg")) { if (-f $c) { $seed = $c; last } }
    if ($seed) { copy($seed, $f) or do { rmdir $d; return (-1, "seed copy failed: $!") } }
    else {
        open my $fh, '>', $f or do { rmdir $d; return (-1, "cannot create: $!") };
        print $fh "\xFF\xD8\xFF\xD9"; close $fh;      # minimal JPEG SOI/EOI
    }

    my $af = "$d/args.txt";
    open my $a, '>', $af or do { unlink $f; rmdir $d; return (0, "argfile: $!") };
    binmode $a, ':raw';
    print $a $f, "\n";          # MUST be absolute: a relative path starting
    close $a;                   # with '-' is silently eaten as an option.

    my $abs = ($f =~ m{^/} || $f =~ m{^[A-Za-z]:[\\/]}) ? 1 : 0;
    my $out = `"$ET" -charset filename=utf8 -@ "$af" -s -FileName 2>&1`;
    unlink $f, $af; rmdir $d;

    return (0, 'probe path was not absolute') unless $abs;
    return index($out, $nbytes) >= 0
        ? (1, 'ExifTool resolved the umlaut path')
        : (0, 'ExifTool did not resolve it: ' . substr($out, 0, 80));
};
check 'kein -m in der Namens-Leiter', sub {
    # -m degradiert "Tag not defined" von einem minor error (der die Zuweisung
    # UEBERSPRINGT) zu ignorierbar (interpoliert LEER -> zerstoert den Namen).
    my @targets = grep { -f $_ }
        File::Spec->catfile($TOOL, 'lib', 'rename-by-date.pl'),
        File::Spec->catfile($TOOL, 'legacy', 'rename-by-date.sh'),
        File::Spec->catfile($TOOL, 'rename-by-date.pl');
    return (-1, 'keine Quelldatei zum Pruefen gefunden') unless @targets;
    my @bad;
    for my $t (@targets) {
        open my $fh, '<', $t or next;
        my $src = do { local $/; <$fh> };
        close $fh;
        # '-m' als eigenes Argument in der Naehe einer Namenszuweisung
        push @bad, $t if $src =~ /(?:^|[\s(,'"])-m(?:[\s),'"]|$)[^\n]{0,120}-(?:Test|File)Name/
                      || $src =~ /-(?:Test|File)Name[^\n]{0,120}(?:^|[\s(,'"])-m(?:[\s),'"]|$)/;
    }
    return @bad ? (0, 'GEFUNDEN in: ' . join(', ', map { (File::Spec->splitpath($_))[2] } @bad))
                : (1, scalar(@targets) . ' Datei(en) geprueft, kein -m');
};

# ================================================== 5. writability and space ==
head 'target directory preconditions';

check 'create-write-unlink probe', sub {
    # Perl's -w operator inspects stat mode bits. On noowners exFAT every file
    # reports 0700 owned by you, so -w returns TRUE on a READ-ONLY mount.
    # Only an actual create tells the truth.
    my $p = File::Spec->catfile($DIR, ".rbd_probe_$$");
    my $lied = (-w $DIR) ? 1 : 0;
    if (open my $fh, '>', $p) {
        print $fh "x"; close $fh; unlink $p;
        return (1, 'writable' . ($lied ? '' : ' (note: -w said no)'));
    }
    my $e = $!;
    return (0, "NOT writable: $e" . ($lied ? "  <- and -w LIED (said yes)" : ''));
};

check 'free space is readable', sub {
    my $free = free_bytes($DIR);
    return defined $free
        ? (1, sprintf("%.1f GiB free", $free / 1073741824))
        : (-1, 'could not determine - fall back to per-file ENOSPC handling');
};

check 'MAX_PATH budget for target', sub {
    # perl.exe is NOT longPathAware (exiftool.exe is). Generated names are
    # "YYYY-MM-DD HH-MM-SS-fff~hhhh.EXT" = 32 chars + separator.
    my $budget = 259 - (length($DIR) + 1 + 32);
    return (1, "not applicable on this OS (len " . length($DIR) . ")") unless $IS_WIN;
    return $budget >= 0 ? (1, "$budget chars of headroom")
                        : (0, "target path too deep by " . abs($budget) . " chars");
};

# ================================================= 6. copy fidelity + hashing ==
head 'copy fidelity (the verify-then-delete foundation)';

check 'copy + utime preserves mtime', sub {
    my $s = File::Spec->catfile($DIR, ".rbd_src_$$");
    my $d = File::Spec->catfile($DIR, ".rbd_dst_$$");
    open my $fh, '>', $s or return (-1, "cannot write probe: $!");
    print $fh "x" x 4096; close $fh;
    my $want = 1577833200;                       # 2020-01-01 00:00:00 UTC
    utime $want, $want, $s;
    my $smt = (stat $s)[9];
    copy($s, $d) or do { unlink $s; return (0, "copy failed: $!") };
    my $naive = (stat $d)[9];
    utime $smt, $smt, $d;
    my $fixed = (stat $d)[9];
    unlink $s, $d;
    return (0, 'utime did not stick') if $fixed != $smt;
    return (1, $naive == $smt
        ? 'preserved (fs kept it anyway)'
        : "copy reset it to $naive; utime restored $fixed (fix required)");
};

check 'filesystem mtime granularity', sub {
    my $p = File::Spec->catfile($DIR, ".rbd_gran_$$");
    open my $fh, '>', $p or return (-1, "cannot write probe: $!");
    close $fh;
    utime 1577833200.777, 1577833200.777, $p;
    my $got = (stat $p)[9];
    unlink $p;
    # exFAT stores 2-second resolution for mtime in some impls, 1s in others.
    return (1, $got == 1577833200 ? 'whole seconds (exFAT-like)' : "reported $got");
};

check 'Digest::MD5 throughput', sub {
    my $buf = "\x5A" x (1024 * 1024);
    my $t0 = time;
    my $ctx = Digest::MD5->new;
    $ctx->add($buf) for 1 .. 64;
    $ctx->hexdigest;
    my $dt = time - $t0;
    return (1, sprintf("%.0f MiB/s", 64 / ($dt || 1e-9)));
};

# ================================================== 7. reveal / browser / pick ==
head 'native integration';

check 'reveal-folder mechanism is available', sub {
    if (!$IS_WIN) {
        return -x '/usr/bin/open' ? (1, "/usr/bin/open (use plain 'open <dir>', not -R)")
                                  : (0, '/usr/bin/open missing');
    }
    # Windows: prefer ShellExecuteW. Win32::API auto-appends 'A' or 'W' based on
    # IsUnicode(); Strawberry is a NON-Unicode build, so a bare 'ShellExecute'
    # silently binds ShellExecuteA and mangles any non-CP1252 event name.
    my $r = eval {
        require Win32::API;
        my $se = Win32::API->new('shell32', 'ShellExecuteW', 'NPPPPI', 'N');
        $se ? 1 : 0;
    };
    return $r ? (1, 'ShellExecuteW bound (named explicitly, not bare ShellExecute)')
              : (-1, 'Win32::API unavailable - fall back to explorer.exe, and NEVER check its exit code (it returns 1 on success)');
};

if ($DO_BROWSER) {
    check 'launch default browser', sub {
        my $url = "http://127.0.0.1:$PORT/?t=deadbeef";
        # URL is restricted to [A-Za-z0-9:/?=._-] on purpose: a literal '%'
        # makes Perl route through cmd.exe, which would expand %VAR%.
        if ($IS_WIN) { system(qq{start "" "$url"}) }   # '' = window title slot
        else         { system('/usr/bin/open', $url) }
        return (1, "launched $url - confirm the query string survived");
    };
} else {
    info('browser launch', 'skipped (pass --browser to test)');
}

if ($DO_PICKER) {
    check 'native folder picker', sub {
        my $p = pick_folder($DIR);
        return defined $p ? (1, "returned: $p") : (-1, 'cancelled or unavailable');
    };
} else {
    info('folder picker', 'skipped (pass --picker to test)');
}

# ==================================================== 8. tag-read timing ======
if ($DO_TIMING) {
    head 'tag-read timing (calibrates the progress bar and chunk size)';
    check '-fast2 over up to 64 files', sub {
        return (0, 'no exiftool') unless $ET;
        no warnings q(once);
        require File::Find;
        my @f;
        File::Find::find(sub {
            return if @f >= 64;
            return unless -f $_;
            return if /^\._/;                       # AppleDouble sidecars
            push @f, $File::Find::name if /\.(jpe?g|mp4|rw2)$/i;
        }, $DIR);
        return (-1, 'no media files under --dir') unless @f;
        my $af = File::Spec->catfile($DIR, ".rbd_args_$$");
        open my $a, '>', $af or return (0, "argfile: $!");
        binmode $a, ':raw';
        print $a encode('UTF-8', $_), "\n" for @f;
        close $a;
        my $t0 = time;
        my $out = `"$ET" -fast2 -charset filename=utf8 -@ "$af" -s -SubSecDateTimeOriginal 2>&1`;
        my $dt = time - $t0;
        unlink $af;
        return (1, sprintf("%d files in %.2fs = %.1f ms/file", scalar @f, $dt, 1000*$dt/@f));
    };
}

# ==================================================== 9. launcher hygiene =====
head 'launcher file format';

for my $spec (['rename-by-date.sh','LF'], ['run-selftest.sh','LF'], ['rename-by-date.bat','CRLF'], ['run-selftest.bat','CRLF']) {
    my ($name, $want) = @$spec;
    my $p = File::Spec->catfile($TOOL, $name);
    next unless -f $p;
    check "$name is $want, no BOM", sub {
        open my $fh, '<', $p or return (-1, "cannot read: $!");
        binmode $fh, ':raw';
        my $head = do { local $/ = \4096; <$fh> };
        my $bom  = (substr($head, 0, 3) eq "\xEF\xBB\xBF") ? 1 : 0;
        my $crlf = ($head =~ /\r\n/) ? 1 : 0;
        return (0, 'has a UTF-8 BOM - cmd.exe will choke on the first token') if $bom;
        if ($want eq 'CRLF') {
            return $crlf ? (1, 'CRLF ok')
                         : (0, 'LF-only .bat - goto/if blocks break on Windows');
        }
        return $crlf ? (0, 'CRLF in a .sh - "bad interpreter: ...^M"')
                     : (1, 'LF ok');
    };
}

# ==================================================== helpers ================
sub free_bytes {
    my ($dir) = @_;
    if (!$IS_WIN) {
        # Mount points contain spaces ("/Volumes/LUMIX 1"), so anchor on the
        # numeric columns from the right rather than splitting on whitespace.
        my @l = `df -k "$dir" 2>/dev/null`;
        return undef unless @l >= 2;
        my @n = ($l[-1] =~ /(\d+)/g);
        return undef unless @n >= 3;
        return $n[2] * 1024;                       # 1k-blocks available
    }
    my $out = `dir /-c "$dir" 2>nul`;
    for my $line (reverse split /\n/, $out) {
        next unless $line =~ /\d/;
        my @n = ($line =~ /(\d+)/g);
        return $n[-1] if @n;                       # last run of digits
    }
    return undef;
}

sub pick_folder {
    my ($start) = @_;
    if (!$IS_WIN) {
        # osascript is background-only: 'tell me to activate' is a no-op, so the
        # dialog must be hosted in Finder or it opens behind the browser.
        # Cancel detection must be NUMERIC (-128) - the message is localised.
        my $as = qq{
            set d to POSIX file "$start" as alias
            tell application "Finder"
                activate
                set f to choose folder default location d
                return POSIX path of f
            end tell
        };
        my $out = `osascript -e '$as' 2>&1`;
        my $rc  = $? >> 8;
        return undef if $rc != 0;                  # -128 = user cancelled
        $out =~ s/\s+$//; $out =~ s{/$}{};         # POSIX path has a trailing /
        return length($out) ? decode('UTF-8', $out) : undef;
    }
    my $ps = <<'PS';
Add-Type -AssemblyName System.Windows.Forms
$s = ''
if ($env:RBD_START) { $s = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:RBD_START)) }
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = 'Select a folder'
$d.ShowNewFolderButton = $true
if ($s -and (Test-Path -LiteralPath $s)) { $d.SelectedPath = $s }
$o = New-Object System.Windows.Forms.Form
$o.TopMost = $true
$r = $d.ShowDialog($o)
$o.Dispose()
if ($r -ne [System.Windows.Forms.DialogResult]::OK) { exit 2 }
[Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($d.SelectedPath)))
exit 0
PS
    my $enc  = encode_base64(encode('UTF-16LE', $ps), '');
    my $pwsh = ($ENV{SystemRoot} || 'C:\\Windows')
             . '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
    return undef unless -e $pwsh;
    local $ENV{RBD_START} = encode_base64(encode('UTF-8', $start), '');
    my $out = `"$pwsh" -NoProfile -NoLogo -STA -ExecutionPolicy Bypass -EncodedCommand $enc 2>NUL`;
    my $rc  = $? >> 8;
    return undef unless $rc == 0 && $out =~ m{^[A-Za-z0-9+/=]+$};
    return decode('UTF-8', decode_base64($out));
}

# ==================================================== summary ================
say_ "", "=" x 62;
printf "  %d passed, %d warnings, %d FAILED\n", $pass, $warn, $fail;
say_ "  failed: $_" for @failed;
say_ $fail ? "  -> fix the FAILures before building on this platform."
           : "  -> platform is good to go.";
exit($fail ? 1 : 0);
