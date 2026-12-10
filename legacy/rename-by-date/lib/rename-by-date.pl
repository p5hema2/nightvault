#!/usr/bin/env perl
#
# rename-by-date.pl - Foto-Import: umbenennen nach Aufnahmezeit, Sessions per
# Lueckenerkennung, Consolidate in Event-Ordner.
#
# Modi:
#   --compare DIR     Abnahme-Test: Perl-Namen gegen `exiftool -TestName` diffen
#   --plan DIR        Plan berechnen und ausgeben (schreibt nichts)
#   --sessions DIR    Sessions per Lueckenerkennung anzeigen
#   (ohne Argument)   GUI starten  [noch nicht implementiert]
#
# Optionen: --recursive  --gap MIN  --target DIR  --dcim  --verbose
#
# PORTABILITAET: laeuft auf macOS /usr/bin/perl 5.34 und dem gebuendelten
# Strawberry Perl 5.32 in win\exiftool_files\. Nur Module, die in BEIDEN
# vorhanden sind. Kein JSON::PP, kein Getopt::Long, kein Term::*, kein fork.
#
# WINDOWS UNVERIFIZIERT: siehe WINDOWS-SELFTEST.md. Jede Windows-Annahme ist im
# Code mit  # WIN-UNVERIFIED:  markiert und hat einen Fallback.

use strict;
use warnings;

use File::Spec;
use File::Copy   qw(copy);
use File::Find   ();
use Digest::MD5  ();
use Encode       qw(encode decode);
use Cwd          qw(abs_path);
use Time::HiRes  qw(time);

our $VERSION = '0.2';

my $IS_WIN = ($^O =~ /MSWin32|cygwin/i) ? 1 : 0;

# ---------------------------------------------------------------- Konstanten --
# Medien, die wir anfassen. Andere Geraete (Recorder, Zweitkamera) benennen
# selbst schon nach Datum und liegen in Geschwister-Ordnern -> nicht anfassen.
my @EXT = qw(jpg jpeg png heic heif tif tiff dng cr2 cr3 nef arw raf orf rw2
             gif webp mp4 mov m4v avi mkv mts m2ts 3gp);
my %IS_EXT = map { $_ => 1 } @EXT;

# Verzeichnisse, die niemals betreten werden.
my %SKIP_DIR = map { lc($_) => 1 } (
    '$RECYCLE.BIN', 'System Volume Information', 'PRIVATE',
    '.Spotlight-V100', '.fseventsd', '.Trashes', '.TemporaryItems',
    '.photo-culler-thumbs',
);

# Tag-Leiter, HOECHSTE Prioritaet zuerst. Jeder SubSec-Rung steht DIREKT ueber
# seinem einfachen Geschwister - im alten Shell-Skript war das vertauscht, so
# dass CreateDate ueber SubSecCreateDate lag und Millisekunden verworfen wurden.
my @LADDER = qw(
    SubSecDateTimeOriginal
    DateTimeOriginal
    SubSecCreateDate
    CreateDate
    SubSecMediaCreateDate
    MediaCreateDate
    FileModifyDate
);

my $SEP = "\x1F";                 # ASCII Unit Separator - in Dateinamen unmoeglich
my $HASH_BYTES = 65536;           # erste 64 KB fuer den Content-Hash

# ---------------------------------------------------------------- Argumente --
# Getopt::Long fehlt im Windows-Bundle -> selbst parsen.
my %OPT = (gap => 90, recursive => 0, dcim => 0, verbose => 0);
my ($MODE, $DIR);
{
    my @a = @ARGV;
    while (@a) {
        my $x = shift @a;
        if    ($x eq '--compare')  { $MODE = 'compare';  $DIR = shift @a }
        elsif ($x eq '--plan')     { $MODE = 'plan';     $DIR = shift @a }
        elsif ($x eq '--sessions') { $MODE = 'sessions'; $DIR = shift @a }
        elsif ($x eq '--recursive' or $x eq '-r') { $OPT{recursive} = 1 }
        elsif ($x eq '--gap')      { $OPT{gap}    = 0 + (shift(@a) // 90) }
        elsif ($x eq '--target')   { $OPT{target} = shift @a }
        elsif ($x eq '--dcim')     { $OPT{dcim}   = 1 }
        elsif ($x eq q{--no-browser}) { $OPT{nobrowser} = 1 }
        elsif ($x eq '--verbose' or $x eq '-v') { $OPT{verbose} = 1 }
        elsif ($x eq '--help' or $x eq '-h') { usage(); exit 0 }
        else { die "unbekannte Option: $x\n" }
    }
}
sub usage {
    open my $fh, '<', $0 or return;
    my $n = 0;
    while (<$fh>) { $n++; last if $n > 2 && !/^#/; print substr($_, 2) if /^#/ && $n > 1 }
}

# ------------------------------------------------------------- ExifTool find --
# Verzeichnis dieses Skripts (aus $0, NIE aus dem cwd: '.' ist seit Perl 5.26
# nicht in @INC, und ein doppelgeklicktes .command startet mit cwd = $HOME).
sub script_dir {
    my ($v, $d) = File::Spec->splitpath(abs_path($0));
    my $t = File::Spec->catpath($v, $d, '');
    $t =~ s{[\\/]+$}{};
    return $t;
}

# Projektwurzel: das Verzeichnis, das mac/ oder win/ enthaelt. Das .pl liegt in
# lib/, die ExifTool-Bundles liegen eine Ebene hoeher - also nach oben suchen,
# statt die Struktur fest zu verdrahten.
sub project_root {
    my $d = script_dir();
    for my $i (0 .. 3) {
        return $d if -d File::Spec->catdir($d, 'mac') || -d File::Spec->catdir($d, 'win');
        my $up = abs_path(File::Spec->catdir($d, File::Spec->updir)) or last;
        last if $up eq $d;
        $d = $up;
    }
    return script_dir();
}
sub find_exiftool {
    my $t = project_root();
    my @c = $IS_WIN
        ? (File::Spec->catfile($t, 'win', 'exiftool.exe'),
           File::Spec->catfile($t, 'exiftool.exe'))
        : (File::Spec->catfile($t, 'mac', 'exiftool'),
           File::Spec->catfile($t, 'exiftool'));
    for my $c (@c) { return $c if -f $c }
    # Systemweite Installation als letzter Ausweg - aber Version kann abweichen.
    for my $p (split(($IS_WIN ? qr/;/ : qr/:/), ($ENV{PATH} // q{}))) {
        next unless length $p;
        my $c = File::Spec->catfile($p, $IS_WIN ? 'exiftool.exe' : 'exiftool');
        return $c if -x $c;
    }
    die "ExifTool nicht gefunden - der komplette Ordner muss vorhanden sein.\n";
}

my $ET = find_exiftool();

# --------------------------------------------------------------- Aufzaehlen --
# Gibt absolute Pfade als BYTE-Strings zurueck (so, wie sie das Dateisystem
# liefert). Nie dekodieren: macOS-exFAT liefert NFD, APFS NFC, und
# Unicode::Normalize fehlt im Windows-Bundle - Stringvergleiche sind unbrauchbar.
sub enumerate {
    my ($root, $recursive) = @_;
    my (@files, @rejected);
    my $depth0 = scalar File::Spec->splitdir($root);

    File::Find::find({
        no_chdir => 1,
        preprocess => sub {
            # Systemordner und Thumb-Caches gar nicht betreten.
            return grep { !( -d "$File::Find::dir/$_" && $SKIP_DIR{lc $_} ) } @_;
        },
        wanted => sub {
            my $p = $File::Find::name;
            if (-d $p) {
                # Ohne --recursive nur die oberste Ebene.
                if (!$recursive && scalar(File::Spec->splitdir($p)) > $depth0) {
                    $File::Find::prune = 1;
                }
                return;
            }
            return unless -f $p;
            my (undef, undef, $base) = File::Spec->splitpath($p);
            return if $base =~ /^\._/;             # AppleDouble-Sidecar
            return if $base =~ /^\./;              # sonstige Dotfiles
            my ($ext) = $base =~ /\.([^.]+)$/;
            return unless defined $ext && $IS_EXT{lc $ext};
            # Tab oder Newline im Namen zerstoert jede zeilenbasierte Ausgabe.
            if ($base =~ /[\t\r\n]/) {
                push @rejected, [$p, 'Name enthaelt Tab oder Zeilenumbruch'];
                return;
            }
            push @files, $p;
        },
    }, $root);

    return (\@files, \@rejected);
}

# ------------------------------------------------------------- Tags einlesen --
# Ein Argfile pro Chunk. -charset filename=utf8 MUSS vor -@ stehen.
# -f erzwingt eine Ausgabezeile pro Datei auch bei fehlenden Tags, damit die
# Zuordnung ueber die Reihenfolge stabil bleibt ($SourceFile interpoliert in -p
# nicht, und $Directory/$FileName wieder zusammenzusetzen ist eine Falle).
sub read_tags {
    my ($files, $on_progress) = @_;
    my %tags;
    my $CHUNK = 200;
    my $done  = 0;

    my $fmt = join($SEP, map { "\$$_" } @LADDER);

    for (my $i = 0; $i < @$files; $i += $CHUNK) {
        my @slice = @$files[$i .. ($i + $CHUNK - 1 > $#$files ? $#$files : $i + $CHUNK - 1)];
        my $af = argfile_write(\@slice);

        # KEIN -m. -m degradiert "Tag not defined" zu ignorierbar, wodurch
        # ExifTool bei -FileName< leer interpoliert und Namen zerstoert.
        my @cmd = ($ET, '-q', '-fast2', '-charset', 'filename=utf8', '-f', '-s3',
                   '-p', $fmt, '-@', $af);
        my $out = run_capture(@cmd);
        unlink $af;

        my @lines = split /\r?\n/, $out;
        # Erwartung: genau eine Zeile pro Datei. Bei Abweichung dieser Chunk
        # datei-fuer-datei nachziehen, statt falsch zuzuordnen.
        if (@lines == @slice) {
            for my $j (0 .. $#slice) { $tags{$slice[$j]} = parse_line($lines[$j]) }
        } else {
            for my $f (@slice) {
                my $a2 = argfile_write([$f]);
                my $o2 = run_capture($ET, '-q', '-fast2', '-charset', 'filename=utf8',
                                     '-f', '-s3', '-p', $fmt, '-@', $a2);
                unlink $a2;
                my ($l) = split /\r?\n/, $o2;
                $tags{$f} = parse_line(defined $l ? $l : '');
            }
        }
        $done += @slice;
        $on_progress->($done, scalar @$files) if $on_progress;
    }
    return \%tags;
}

sub parse_line {
    my ($line) = @_;
    my @v = split /\Q$SEP\E/, (defined $line ? $line : ''), -1;
    my %t;
    for my $k (0 .. $#LADDER) {
        my $v = defined $v[$k] ? $v[$k] : '';
        $v = '' if $v eq '-';                  # -f liefert '-' fuer fehlende Tags
        $t{$LADDER[$k]} = $v;
    }
    return \%t;
}

sub argfile_write {
    my ($paths) = @_;
    my $dir = $ENV{TMPDIR} || $ENV{TEMP} || $ENV{TMP} || ($IS_WIN ? 'C:\\Windows\\Temp' : '/tmp');
    # Argfile NIE auf die Karte: die kann schreibgeschuetzt sein, und Reste
    # landen sonst im Foto-Archiv.
    my $af = File::Spec->catfile($dir, "rbd_args_" . $$ . "_" . int(time * 1000) . ".txt");
    open my $fh, '>', $af or die "Argfile $af: $!\n";
    binmode $fh, ':raw';
    for my $p (@$paths) {
        # Absolut ist Pflicht: ein relativer Pfad mit '-' am Anfang wird still
        # als unbekannte Option verschluckt, '-ver' wuerde AUSGEFUEHRT.
        die "Argfile-Eintrag nicht absolut: $p\n"
            unless $p =~ m{^/} || $p =~ m{^[A-Za-z]:[\\/]} || $p =~ m{^\\\\};
        print $fh $p, "\n";
    }
    close $fh;
    return $af;
}

sub run_capture {
    # Optionaler erster Parameter: {quiet_err=>1} unterdrueckt die stderr des
    # Kindprozesses. Gebraucht fuer den Referenzlauf, der massenhaft erwartete
    # "[minor] Tag not defined"-Warnungen erzeugt - genau der Mechanismus, der
    # die Leiter funktionieren laesst.
    my $quiet_err = 0;
    if (ref $_[0] eq 'HASH') { $quiet_err = shift(@_)->{quiet_err} }
    my @cmd = @_;

    # STDERR muss VOR dem fork umgebogen werden, sonst erbt das Kind das alte.
    my $olderr;
    if ($quiet_err) {
        open($olderr, '>&', \*STDERR) or undef $olderr;
        open(STDERR, '>', File::Spec->devnull) or do {
            if ($olderr) { open(STDERR, '>&', $olderr); undef $olderr }
        };
    }

    # Listenform: umgeht die Shell auf beiden Plattformen, also kein Quoting
    # und keine Metazeichen-Probleme mit Pfaden.
    my $out = '';
    # WIN-UNVERIFIED: open q{-|} in LISTENFORM auf Strawberry Perl. Win32 hat
    # keinen echten fork; die Listenform vermeidet die Shell, ist aber ein anderer
    # Codepfad als auf Unix. Fallback: Ausgabe per exiftool -w in eine Datei
    # schreiben und die lesen (kein Pipe).
    if (open my $ph, '-|', @cmd) {
        binmode $ph, ':raw';
        local $/;
        $out = <$ph>;
        close $ph;
    }

    if ($olderr) { open(STDERR, '>&', $olderr) }
    return defined $out ? $out : '';
}

# ------------------------------------------------------ Name aus Tags bauen --
# "YYYY:MM:DD HH:MM:SS(.frac)(+TZ)"  ->  "YYYY-MM-DD HH-MM-SS-fff"
# Zeitzone wird verworfen (Wanduhrzeit ist gewollt), Sekundenbruchteile werden
# RECHTS auf 3 Stellen aufgefuellt: ".5" sind 500 ms, nicht 5.
sub parse_stamp {
    my ($v) = @_;
    return undef unless defined $v && length $v;
    my ($Y,$M,$D,$h,$m,$s,$f) =
        $v =~ /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?/
        or return undef;
    # Bereichsschutz: ExifTool liefert bei leerem Tag gern 0000:00:00 00:00:00,
    # und eine Kamera mit zurueckgesetzter Uhr liefert 2000 oder 1970.
    return undef if $Y < 1990 || $Y > 2100;
    return undef if $M < 1 || $M > 12 || $D < 1 || $D > 31;
    return undef if $h > 23 || $m > 59 || $s > 59;
    my $ms = substr(((defined $f ? $f : '') . '000'), 0, 3);
    return {
        name  => sprintf('%04d-%02d-%02d %02d-%02d-%02d-%s', $Y,$M,$D,$h,$m,$s,$ms),
        epoch => stamp_epoch($Y,$M,$D,$h,$m,$s),
        ms    => 0 + $ms,
    };
}

# Eigene Kalenderrechnung statt POSIX::mktime: POSIX ist im Windows-Bundle da,
# aber mktime interpretiert lokale Zeitzone/DST - genau das wollen wir NICHT.
# Diese Stempel sind Wanduhrzeit; fuer Lueckenerkennung brauchen wir eine
# monotone Zahl ohne DST-Sprung.
sub stamp_epoch {
    my ($Y,$M,$D,$h,$m,$s) = @_;
    my @cum = (0,31,59,90,120,151,181,212,243,273,304,334);
    my $leaps = int(($Y-1)/4) - int(($Y-1)/100) + int(($Y-1)/400);
    my $days  = ($Y-1)*365 + $leaps + $cum[$M-1] + ($D-1);
    $days++ if $M > 2 && (($Y%4==0 && $Y%100!=0) || $Y%400==0);
    return (($days*24 + $h)*60 + $m)*60 + $s;
}

# Erster Rung der Leiter, der einen plausiblen Stempel liefert.
sub name_from_tags {
    my ($t) = @_;
    for my $rung (@LADDER) {
        my $p = parse_stamp($t->{$rung});
        return ($p, $rung) if $p;
    }
    return (undef, undef);
}

# ------------------------------------------------------------ Content-Hash ---
# Erste 64 KB + Dateigroesse. Reicht zur Unterscheidung zweier Fotos, ohne
# 2,6 GB Video zu lesen. NICHT als Integritaetspruefung gedacht - dafuer laeuft
# beim Kopieren das volle MD5 mit.
sub content_key {
    my ($path) = @_;
    my $size = -s $path;
    return sprintf('z%07x', 0) unless defined $size;
    open my $fh, '<', $path or return sprintf('e%07x', $size & 0xFFFFFFF);
    binmode $fh, ':raw';
    my $buf = '';
    read $fh, $buf, $HASH_BYTES;
    close $fh;
    my $ctx = Digest::MD5->new;
    $ctx->add($size);
    $ctx->add($buf);
    return substr($ctx->hexdigest, 0, 8);
}

sub stem_of {
    my ($path) = @_;
    my (undef, $dir, $base) = File::Spec->splitpath($path);
    my ($stem, $ext) = $base =~ /^(.*)\.([^.]+)$/ ? ($1, $2) : ($base, '');
    return ($dir, $stem, $ext);
}

# ----------------------------------------------------------------- Sessions --
# Nach Aufnahmezeit sortieren, an Luecken > gap Minuten trennen. Das haelt eine
# Clubnacht 21:05 -> 04:03 zusammen, was eine Trennung nach Kalendertag
# mitten im Event zerschnitten haette.
sub build_sessions {
    my ($files, $tags, $gap_min) = @_;
    my (@dated, @undated);
    for my $f (@$files) {
        my ($p, $rung) = name_from_tags($tags->{$f} || {});
        if ($p) { push @dated, { path => $f, %$p, rung => $rung } }
        else    { push @undated, { path => $f } }
    }
    @dated = sort { $a->{epoch} <=> $b->{epoch} || $a->{ms} <=> $b->{ms}
                    || $a->{path} cmp $b->{path} } @dated;

    my @sess;
    my $gap = $gap_min * 60;
    for my $it (@dated) {
        if (!@sess || $it->{epoch} - $sess[-1]{last} > $gap) {
            push @sess, { items => [$it], first => $it->{epoch}, last => $it->{epoch} };
        } else {
            push @{ $sess[-1]{items} }, $it;
            $sess[-1]{last} = $it->{epoch};
        }
    }
    # Kein Auto-Skip nach Dateianzahl: die Lueckenerkennung ERZEUGT kleine
    # Sessions aus einem echten Drehtag (Tag 2 des Festivals = 9/1/9/5 Dateien).
    # Nur markieren, nie stillschweigend weglassen.
    for my $i (0 .. $#sess) {
        my $s = $sess[$i];
        my $iso_before = ($i == 0) ? 1e9 : $s->{first} - $sess[$i-1]{last};
        my $iso_after  = ($i == $#sess) ? 1e9 : $sess[$i+1]{first} - $s->{last};
        my $isolation  = $iso_before < $iso_after ? $iso_before : $iso_after;
        $s->{n}       = scalar @{ $s->{items} };
        $s->{isolated} = ($isolation > 6*3600 && $s->{n} < 5) ? 1 : 0;
        $s->{small}    = ($s->{n} < 10) ? 1 : 0;
        $s->{label}    = $s->{items}[0]{name};
        $s->{date}     = substr($s->{items}[0]{name}, 0, 10);
    }
    return (\@sess, \@undated);
}

sub fmt_span {
    my ($s) = @_;
    my $a = $s->{items}[0]{name};
    my $b = $s->{items}[-1]{name};
    my $h = ($s->{last} - $s->{first}) / 3600;
    return sprintf('%s -> %s  %5d Datei(en)  %5.1fh', substr($a,0,16), substr($b,11,5),
                   $s->{n}, $h);
}

# --------------------------------------------------------- Namen zuteilen ----
# Namensraum ist das ZIELVERZEICHNIS, nicht der Lauf. Kollisionen werden mit
# einem Content-Hash aufgeloest, nie mit einem laufenden Zaehler: Zaehler
# werden in readdir-Reihenfolge verteilt (plattformabhaengig) und rutschen nach,
# wenn eine Datei geloescht wird - dadurch erbt ein Foto das Cull-Urteil eines
# anderen. Ein Hash ist eine reine Funktion aus Inhalt und Zeit.
sub allocate_names {
    my ($items, $target_dir) = @_;

    # Namensraum mit dem vorbefuellen, was im Ziel schon liegt.
    my %taken;
    if (defined $target_dir && -d $target_dir) {
        if (opendir my $dh, $target_dir) {
            while (defined(my $e = readdir $dh)) {
                next if $e eq '.' || $e eq '..' || $e =~ /^\._/;
                $taken{lc $e} = File::Spec->catfile($target_dir, $e);
            }
            closedir $dh;
        }
    }

    # Nach (Quellordner, Dateistamm) gruppieren: RAW+JPG eines Schusses muessen
    # denselben Basisnamen UND dasselbe Suffix bekommen, sonst zeigt die .RW2
    # spaeter auf ein anderes Foto als die .JPG mit gleichem Stamm.
    my %group;
    for my $it (@$items) {
        my ($dir, $stem, $ext) = stem_of($it->{path});
        push @{ $group{"$dir\x00$stem"} }, { %$it, ext => $ext };
    }

    my @plan;
    for my $key (sort keys %group) {
        my @mem = @{ $group{$key} };
        # Bester Name der Gruppe gewinnt fuer alle Mitglieder.
        my ($best) = sort { $a->{epoch} <=> $b->{epoch} || $b->{ms} <=> $a->{ms} } @mem;
        my $base = $best->{name};

        # Braucht die Gruppe ein Suffix? Nur pruefen, wenn irgendein Mitglied
        # kollidiert - dann bekommen ALLE dasselbe Suffix.
        my $suffix = '';
        my $skip_all = 0;
        for my $m (@mem) {
            my $cand = lc("$base.$m->{ext}");
            next unless exists $taken{$cand};
            my $existing = $taken{$cand};
            # Gleicher Inhalt -> schon importiert, nichts zu tun.
            if (-f $existing && content_key($existing) eq content_key($m->{path})) {
                $skip_all = 1;
                next;
            }
            $suffix = '~' . substr(content_key($m->{path}), 0, 4);
        }

        for my $m (@mem) {
            my $name = $base . $suffix . '.' . $m->{ext};
            push @plan, {
                src    => $m->{path},
                name   => $name,
                base   => $base,
                rung   => $m->{rung},
                action => $skip_all ? 'skip-identical' : 'rename',
            };
            $taken{lc $name} = defined $target_dir
                ? File::Spec->catfile($target_dir, $name) : $name;
        }
    }
    return \@plan;
}

# ================================================================ MODI =======

# --- Referenzlauf: exakt die Leiter des ausgelieferten Shell-Skripts ---------
# Reproduziert das ALTE Verhalten, damit wir dagegen diffen koennen. Rung-
# Reihenfolge hier absichtlich niedrig->hoch (letzte gueltige Zuweisung gewinnt)
# und mit der alten, vertauschten SubSec-Sortierung.
sub reference_names {
    my ($dir, $recursive) = @_;
    my $EXPR = 's{^(\d+):(\d+):(\d+)[ T](\d+):(\d+):(\d+)(?:\.(\d+))?.*$}'
             . '{my $f=substr((defined $7?$7:q{})."000",0,3);'
             . 'qq{$1-$2-$3 $4-$5-$6-$f}}se';
    my @old = qw(FileModifyDate SubSecMediaCreateDate MediaCreateDate
                 SubSecCreateDate CreateDate DateTimeOriginal
                 SubSecDateTimeOriginal);
    my @args;
    push @args, "-TestName<\${$_;$EXPR}%-c.%e" for @old;
    my @ext;
    push @ext, ('-ext', $_) for @EXT;

    # KEIN -m: das wuerde "Tag not defined" ignorierbar machen und ExifTool
    # leer interpolieren lassen -> P1044029.JPG wird zu .JPG.
    my @cmd = ($ET, ($recursive ? ('-r') : ()), @args, @ext, $dir);
    my $out = run_capture({quiet_err=>1}, @cmd);

    my %ref;
    for my $l (split /\r?\n/, $out) {
        next unless $l =~ /^'(.+)'\s+-->\s+'(.+)'$/;
        my ($src, $dst) = ($1, $2);
        my (undef, undef, $base) = File::Spec->splitpath($dst);
        $ref{$src} = $base;
    }
    return \%ref;
}

sub mode_compare {
    my ($dir) = @_;
    print "Abnahme-Test: Perl-Engine gegen `exiftool -TestName` (alte Leiter)\n";
    print "Verzeichnis: $dir", ($OPT{recursive} ? " (rekursiv)" : ""), "\n\n";

    my ($files, $rejected) = enumerate($dir, $OPT{recursive});
    printf "%d Mediendateien gefunden%s\n", scalar @$files,
        (@$rejected ? sprintf(", %d uebersprungen", scalar @$rejected) : '');
    print "  uebersprungen: $_->[0] ($_->[1])\n" for @$rejected;
    return 1 unless @$files;

    my $t0 = time;
    my $tags = read_tags($files, sub {
        my ($d, $n) = @_;
        printf "\r  Tags lesen: %d/%d", $d, $n;
        print "\n" if $d == $n;
    });
    printf "  %.1fs (%.1f ms/Datei)\n\n", time-$t0, 1000*(time-$t0)/scalar(@$files);

    my @items;
    for my $f (@$files) {
        my ($p, $rung) = name_from_tags($tags->{$f} || {});
        push @items, { path => $f, %{ $p || {} }, rung => $rung } if $p;
    }
    my $plan = allocate_names(\@items, undef);
    my %mine = map { $_->{src} => $_->{name} } @$plan;

    print "  Referenzlauf (alte Leiter) ...\n";
    my $ref = reference_names($dir, $OPT{recursive});
    printf "  %d Referenznamen\n\n", scalar keys %$ref;

    my (%cls, @other);
    for my $f (@$files) {
        my $a = $mine{$f};
        my $b = $ref->{$f};
        if (!defined $a && !defined $b) { $cls{'beide ohne Namen'}++; next }
        if (!defined $a) { push @other, [$f, '(kein Perl-Name)', $b]; next }
        if (!defined $b) { $cls{'nur Perl hat Namen (Referenz uebersprungen)'}++; next }
        if ($a eq $b)    { $cls{'identisch'}++; next }

        # Erwartete Abweichung 1: SubSec-Verbesserung. Alte Leiter hatte
        # CreateDate ueber SubSecCreateDate, verlor also die Millisekunden.
        my ($an) = $a =~ /^(.*?)(?:~[0-9a-f]{4})?\.[^.]+$/;
        my ($bn) = $b =~ /^(.*?)(?:-\d+)?\.[^.]+$/;
        if (defined $an && defined $bn) {
            if ($an eq $bn) { $cls{'nur Suffix (%-c vs ~hash)'}++; next }
            my ($ap, $ams) = $an =~ /^(.*)-(\d{3})$/ ? ($1,$2) : ($an,'');
            my ($bp, $bms) = $bn =~ /^(.*)-(\d{3})$/ ? ($1,$2) : ($bn,'');
            if ($ap eq $bp && $bms eq '000' && $ams ne '000') {
                $cls{'SubSec-Verbesserung (ms zurueckgewonnen)'}++; next;
            }
        }
        push @other, [$f, $a, $b];
    }

    print "Ergebnis\n", "-" x 62, "\n";
    printf "  %-46s %6d\n", $_, $cls{$_} for sort keys %cls;
    printf "  %-46s %6d\n", 'UNERKLAERTE Abweichungen', scalar @other;
    if (@other) {
        print "\nUnerklaerte Abweichungen (erste 15):\n";
        for my $o (@other[0 .. ($#other > 14 ? 14 : $#other)]) {
            my (undef, undef, $b) = File::Spec->splitpath($o->[0]);
            print "  $b\n    Perl:      $o->[1]\n    Referenz:  $o->[2]\n";
        }
    }
    print "\n", (@other ? "FEHLGESCHLAGEN - jede Abweichung muss erklaerbar sein.\n"
                        : "BESTANDEN - alle Abweichungen sind die beiden erwarteten Klassen.\n");
    return @other ? 1 : 0;
}

sub mode_sessions {
    my ($dir) = @_;
    my ($files, $rejected) = enumerate($dir, $OPT{recursive});
    printf "%d Mediendateien in %s%s\n\n", scalar @$files, $dir,
        ($OPT{recursive} ? ' (rekursiv)' : '');
    return 1 unless @$files;

    my $tags = read_tags($files, sub {
        my ($d,$n)=@_; printf "\r  Tags lesen: %d/%d", $d, $n; print "\n" if $d==$n;
    });
    my ($sess, $undated) = build_sessions($files, $tags, $OPT{gap});

    printf "\nSessions bei %d min Luecke: %d\n", $OPT{gap}, scalar @$sess;
    print "-" x 74, "\n";
    for my $i (0 .. $#$sess) {
        my $s = $sess->[$i];
        my @flag;
        push @flag, 'KLEIN'    if $s->{small};
        push @flag, 'ISOLIERT' if $s->{isolated};
        printf "  S%-2d %s%s\n", $i+1, fmt_span($s),
            (@flag ? '  [' . join('/', @flag) . ']' : '');
        if ($i < $#$sess) {
            my $g = ($sess->[$i+1]{first} - $s->{last}) / 3600;
            printf "      %s Luecke %.1fh\n", '.' x 6, $g;
        }
    }
    if (@$undated) {
        printf "\n  Ohne Aufnahmedatum: %d Dateien (eigener Eimer, keine Session)\n",
            scalar @$undated;
        my (undef,undef,$b) = File::Spec->splitpath($undated->[0]{path});
        print "    z.B. $b\n";
    }
    print "\nVorschlag Event-Ordner (Datum der fruehesten Session + dein Name):\n";
    printf "  %s - <Eventname>\n", $sess->[0]{date} if @$sess;
    return 0;
}

sub mode_plan {
    my ($dir) = @_;
    my ($files, $rejected) = enumerate($dir, $OPT{recursive});
    printf "%d Mediendateien\n", scalar @$files;
    return 1 unless @$files;
    my $tags = read_tags($files, sub {
        my ($d,$n)=@_; printf "\r  Tags lesen: %d/%d", $d, $n; print "\n" if $d==$n;
    });
    my @items;
    my %by_rung;
    for my $f (@$files) {
        my ($p, $rung) = name_from_tags($tags->{$f} || {});
        if ($p) { push @items, { path => $f, %$p, rung => $rung }; $by_rung{$rung}++ }
        else    { $by_rung{'(keiner)'}++ }
    }
    my $target = $OPT{target};
    my $plan = allocate_names(\@items, $target);

    print "\nNamensquelle:\n";
    printf "  %-26s %5d\n", $_, $by_rung{$_} for sort keys %by_rung;

    my %act;
    $act{$_->{action}}++ for @$plan;
    print "\nAktionen:\n";
    printf "  %-26s %5d\n", $_, $act{$_} for sort keys %act;

    my @sfx = grep { $_->{name} =~ /~[0-9a-f]{4}\./ } @$plan;
    printf "\n  Kollisionen mit Hash-Suffix: %d\n", scalar @sfx;
    print "\nErste 10 Zuordnungen:\n";
    for my $p (@$plan[0 .. ($#$plan > 9 ? 9 : $#$plan)]) {
        my (undef,undef,$b) = File::Spec->splitpath($p->{src});
        printf "  %-18s -> %s\n", $b, $p->{name};
    }
    return 0;
}

# ============================================================================
# HTTP-SERVER
# ============================================================================
# Kein fork: auf Win32 ist fork Thread-Emulation, und Sockets/Job-Zustand
# landen im falschen Interpreter. Stattdessen EIN Prozess, eine 4-arg-select-
# Schleife, und lange Jobs laufen in Haeppchen (siehe job_tick).
#
# Die Seite ist EINE Datei mit inline CSS+JS. Das ist keine Faulheit: damit
# entsteht nur ein einziger Asset-Request, wodurch der Single-Thread-Server
# nicht blockieren kann, waehrend der Browser auf ein zweites File wartet.

use IO::Socket::INET;
use Socket qw(SOL_SOCKET SO_REUSEADDR);

my $SRV;          # Listen-Socket
my $PORT;         # ephemer
my $TOKEN;        # Einmal-Token in der URL
my %JOB;          # Zustandsmaschine
my $LAST_HIT;     # fuer den Watchdog
my $QUIT = 0;
my $RESPONDED;    # hat der Handler schon geantwortet? (Fehlerpfad im Loop)

# --- Token ohne Math::Random -------------------------------------------------
# Nur Digest::MD5, Time::HiRes und $$ sind garantiert vorhanden. Hex-Zeichen
# sind Absicht: ein '%' in der URL wuerde Perl auf Windows ueber cmd.exe
# routen, das dann %VAR% expandiert.
sub make_token {
    my $ctx = Digest::MD5->new;
    $ctx->add($$, time(), $0, scalar(%ENV));
    $ctx->add(\$ctx);                      # Adresse als zusaetzliche Entropie
    $ctx->add(rand());                     # falls srand initialisiert ist
    return substr($ctx->hexdigest, 0, 24);
}

sub jenc;
# --- Minimaler JSON-Encoder --------------------------------------------------
# JSON::PP fehlt im Windows-Bundle. Wir kontrollieren jeden Wert selbst, also
# reicht ein Encoder fuer Skalar/Array/Hash. Strings werden als UTF-8-Bytes
# behandelt und nur die JSON-Pflichtzeichen escapt.
sub jesc {
    my ($s) = @_;
    $s = '' unless defined $s;
    $s =~ s/\\/\\\\/g;
    $s =~ s/"/\\"/g;
    $s =~ s/\n/\\n/g;
    $s =~ s/\r/\\r/g;
    $s =~ s/\t/\\t/g;
    $s =~ s/([\x00-\x1F])/sprintf('\\u%04x', ord $1)/ge;
    return '"' . $s . '"';
}
sub jenc {
    my ($v) = @_;
    return 'null' unless defined $v;
    my $r = ref $v;
    if ($r eq 'ARRAY') { return '[' . join(',', map { jenc($_) } @$v) . ']' }
    if ($r eq 'HASH')  {
        return '{' . join(',', map { jesc($_) . ':' . jenc($v->{$_}) } sort keys %$v) . '}';
    }
    if ($r eq 'SCALAR') { return $$v ? 'true' : 'false' }   # \1 / \0 fuer Bool
    # Zahlen unquoted, alles andere als String.
    return $v if $v =~ /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/;
    return jesc($v);
}

# --- URL-Decoding ------------------------------------------------------------
# Arbeitet auf BYTES. Nie dekodieren: Pfade gehen als Bytes ans Dateisystem,
# und macOS-exFAT liefert NFD, APFS NFC - Unicode::Normalize fehlt auf Windows.
sub urldec {
    my ($s) = @_;
    return '' unless defined $s;
    $s =~ tr/+/ /;
    $s =~ s/%([0-9a-fA-F]{2})/chr(hex($1))/ge;
    return $s;
}
sub parse_query {
    my ($qs) = @_;
    my %q;
    for my $pair (split /[&;]/, (defined $qs ? $qs : '')) {
        next unless length $pair;
        my ($k, $v) = split /=/, $pair, 2;
        $q{urldec($k)} = urldec($v);
    }
    return \%q;
}

# --- Antwort schreiben -------------------------------------------------------
# Immer Connection: close. Keep-alive waere schneller, wuerde aber im
# Single-Thread-Server eine Leerlaufverbindung zum Blocker machen.
sub respond {
    my ($cl, $status, $ctype, $body, $extra) = @_;
    $body = '' unless defined $body;
    my @h = (
        "HTTP/1.1 $status",
        "Content-Type: $ctype",
        'Content-Length: ' . length($body),
        'Connection: close',
        'Cache-Control: no-store',
        'X-Content-Type-Options: nosniff',
        # CSP fuer eine Single-File-Seite: inline script+style muessen erlaubt
        # sein, sonst blockiert die Seite sich selbst.
        "Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; "
            . "style-src 'unsafe-inline'; img-src data:; connect-src 'self'; "
            . "form-action 'none'; base-uri 'none'",
        'Referrer-Policy: no-referrer',
    );
    push @h, @$extra if $extra;
    print $cl join("\r\n", @h), "\r\n\r\n", $body;
    $RESPONDED = 1;
}
sub respond_json {
    my ($cl, $data, $status) = @_;
    respond($cl, ($status || '200 OK'), 'application/json; charset=utf-8', jenc($data));
}

# --- Sicherheitstor ----------------------------------------------------------
# Loopback ist KEINE Autorisierungsgrenze: jeder lokale Prozess und jede Seite
# im Browser kann auf 127.0.0.1 POSTen. Dieser Server benennt und verschiebt
# Dateien - also drei Huerden.
sub auth_ok {
    my ($method, $hdr, $query) = @_;

    # 1. Token. Das ist die eigentliche Autorisierung - Loopback ist KEINE
    # Grenze: jeder lokale Prozess und jede Seite im Browser kann auf
    # 127.0.0.1 POSTen, und dieser Server benennt und verschiebt Dateien.
    my $t = $query->{t};
    return (0, 'Token fehlt oder falsch')
        unless defined $t && length($t) == length($TOKEN) && $t eq $TOKEN;

    # 2. Host muss unser Loopback-Port sein (DNS-Rebinding-Hygiene).
    my $host = lc($hdr->{host} || '');
    return (0, "Host nicht erlaubt: $host")
        unless $host eq "127.0.0.1:$PORT" || $host eq "localhost:$PORT";

    # 3. Cross-Origin. WICHTIGE Unterscheidung: bei einer Top-Level-Navigation
    # schickt Chrome Sec-Fetch-Site: cross-site, wenn der Aufruf aus einer
    # anderen Herkunft kam - etwa aus chrome://newtab oder einem Lesezeichen.
    # Das ist der LEGITIME Einstieg. Die Regel darf also nur fuer fetch/XHR
    # gelten, wo same-origin garantiert ist; die Navigation selbst wird allein
    # vom Token geschuetzt und darf nur GET sein.
    my $sfs  = lc($hdr->{'sec-fetch-site'} || '');
    my $mode = lc($hdr->{'sec-fetch-mode'} || '');
    my $dest = lc($hdr->{'sec-fetch-dest'} || '');
    my $is_nav = ($mode eq 'navigate' || $dest eq 'document') ? 1 : 0;

    if ($is_nav) {
        # Ein cross-site POST waere eine Formular-Attacke. Nur GET zulassen.
        return (0, 'Navigation nur per GET') unless $method eq 'GET';
        return (1, undef);
    }

    return (0, "Cross-Origin abgelehnt: $sfs")
        if length($sfs) && $sfs ne 'same-origin' && $sfs ne 'none';
    my $org = $hdr->{origin};
    if (defined $org && length $org) {
        return (0, "Origin nicht erlaubt: $org")
            unless $org =~ m{^https?://(?:127\.0\.0\.1|localhost):$PORT$}i;
    }
    return (1, undef);
}

# --- Eine Verbindung bedienen ------------------------------------------------
sub serve_client {
    my ($cl) = @_;
    $cl->autoflush(1);
    binmode $cl, ':raw';

    # Header bis zur Leerzeile lesen, mit Deckel gegen einen boesen Client.
    my $buf = '';
    while ($buf !~ /\r?\n\r?\n/) {
        my $n = sysread($cl, my $chunk, 8192);
        last if !defined $n || $n == 0;
        $buf .= $chunk;
        return respond($cl, '431 Request Header Fields Too Large', 'text/plain', 'zu gross')
            if length($buf) > 65536;
    }
    my ($head, $rest) = split /\r?\n\r?\n/, $buf, 2;
    return unless defined $head && length $head;

    my @lines = split /\r?\n/, $head;
    my $reqline = shift @lines;
    my ($method, $uri) = $reqline =~ /^(\w+)\s+(\S+)/ or return;

    my %hdr;
    for my $l (@lines) {
        my ($k, $v) = $l =~ /^([^:]+):\s*(.*)$/ or next;
        $hdr{lc $k} = $v;
    }

    my ($path, $qs) = split /\?/, $uri, 2;
    my $query = parse_query($qs);

    # Body nachlesen (nur POST, klein)
    my $body = defined $rest ? $rest : '';
    my $want = 0 + ($hdr{'content-length'} || 0);
    return respond($cl, '413 Payload Too Large', 'text/plain', 'zu gross') if $want > 1048576;
    while (length($body) < $want) {
        my $n = sysread($cl, my $chunk, 8192);
        last if !defined $n || $n == 0;
        $body .= $chunk;
    }
    my $post = parse_query($body);
    # POST-Felder gewinnen, Token darf aus der Query kommen
    $post->{t} = $query->{t} unless defined $post->{t};

    $LAST_HIT = time();

    my ($ok, $why) = auth_ok($method, \%hdr, ($method eq 'POST' ? $post : $query));
    if (!$ok) {
        return respond($cl, '403 Forbidden', 'text/plain; charset=utf-8', "abgelehnt: $why");
    }

    return route($cl, $method, $path, $query, $post);
}

# --- Freier Platz, portabel ohne Filesys::* ----------------------------------
sub free_bytes {
    my ($dir) = @_;
    return undef unless defined $dir && -d $dir;
    if (!$IS_WIN) {
        # Mountpoints enthalten Leerzeichen ("/Volumes/LUMIX 1"), also von
        # rechts auf die Zahlenspalten ankern statt zu splitten.
        my @l = `df -k "$dir" 2>/dev/null`;
        return undef unless @l >= 2;
        my @n = ($l[-1] =~ /(\d+)/g);
        return @n >= 3 ? $n[2] * 1024 : undef;
    }
    # WIN-UNVERIFIED: 'dir /-c' auf nicht-englischem Windows. Die Regel
    # "letzte Zifferngruppe der letzten nicht-leeren Zeile" ist konstruktions-
    # bedingt locale-unabhaengig. Fallback: fsutil volume diskfree.
    my $out = `dir /-c "$dir" 2>nul`;
    for my $line (reverse split /\n/, $out) {
        next unless $line =~ /\d/;
        my @n = ($line =~ /(\d+)/g);
        return $n[-1] if @n;
    }
    return undef;
}

sub human {
    my ($b) = @_;
    return '?' unless defined $b;
    return sprintf('%.1f GB', $b / 1e9) if $b >= 1e9;
    return sprintf('%.0f MB', $b / 1e6);
}

# --- Kandidaten-Volumes ------------------------------------------------------
# Beide Karten heissen LUMIX, und die Mountpunkte tauschen. Deshalb NIE nach
# Name identifizieren: Groesse, freier Platz und Device muessen sichtbar sein,
# damit man die richtige Karte erkennt.
sub list_volumes {
    my @v;
    if (!$IS_WIN) {
        if (opendir my $dh, '/Volumes') {
            for my $e (sort readdir $dh) {
                next if $e =~ /^\.\.?$/;
                my $p = "/Volumes/$e";
                next unless -d $p;
                my @st = stat($p);
                push @v, {
                    path   => $p,
                    label  => $e,
                    free   => free_bytes($p),
                    dev    => (@st ? $st[0] : undef),
                    ino    => (@st ? $st[1] : undef),
                    hasdcim => (-d "$p/DCIM" ? \1 : \0),
                    writable => probe_writable($p) ? \1 : \0,
                };
            }
            closedir $dh;
        }
    } else {
        # WIN-UNVERIFIED: Laufwerksbuchstaben durchprobieren. Fallback: der
        # Nutzer tippt den Pfad ins Textfeld, das immer sichtbar ist.
        for my $L ('A' .. 'Z') {
            my $p = "$L:\\";
            next unless -d $p;
            my @st = stat($p);
            push @v, {
                path => $p, label => "$L:",
                free => free_bytes($p),
                dev  => (@st ? $st[0] : undef), ino => (@st ? $st[1] : undef),
                hasdcim => (-d "$p\\DCIM" ? \1 : \0),
                writable => probe_writable($p) ? \1 : \0,
            };
        }
    }
    return \@v;
}

# Perls -w prueft stat-Modusbits. Auf noowners-exFAT meldet jede Datei 0700 und
# gehoert dir - -w liefert also TRUE auf einem READ-ONLY-Mount. Nur ein echter
# Schreibversuch sagt die Wahrheit.
sub probe_writable {
    my ($dir) = @_;
    return 0 unless defined $dir && -d $dir;
    my $p = File::Spec->catfile($dir, ".rbd_w_$$");
    if (open my $fh, '>', $p) { print $fh 'x'; close $fh; unlink $p; return 1 }
    return 0;
}

# --- UTF-16LE ohne Encode::Unicode -------------------------------------------
# Das gebuendelte ExifTool-Perl (win\exiftool_files\lib\Encode\) enthaelt nur
# Alias, Config, Encoding und MIME - kein Unicode.pm. Encode::encode(
# 'UTF-16LE', ...) stirbt dort mit "Unknown encoding 'UTF-16LE'", waehrend
# UTF-8 funktioniert, weil es in Encodes Kern steckt. pack 'v*' ist Perl-Kern,
# deckt die ganze BMP ab und liefert auf beiden Plattformen dieselben Bytes.
sub utf16le {
    my ($s) = @_;
    return pack('v*', unpack('U*', $s));
}

# --- Nativer Ordner-Dialog ---------------------------------------------------
sub pick_folder {
    my ($start) = @_;
    if (!$IS_WIN) {
        # osascript laeuft im Hintergrund: 'tell me to activate' ist ein No-Op,
        # der Dialog MUSS in Finder gehostet werden, sonst oeffnet er hinter
        # dem Browser. Abbruch wird NUMERISCH erkannt (-128) - die Meldung ist
        # lokalisiert (hier de_DE).
        $start = '/' unless defined $start && -d $start;
        my $esc = $start; $esc =~ s/(["\\])/\\$1/g;
        my $as = qq{set d to POSIX file "$esc" as alias\n}
               . qq{tell application "Finder"\n}
               . qq{  activate\n}
               . qq{  set f to choose folder default location d\n}
               . qq{  return POSIX path of f\n}
               . qq{end tell\n};
        my @cmd = ('osascript');
        for my $line (split /\n/, $as) { push @cmd, '-e', $line }
        my $out = '';
        if (open my $ph, '-|', @cmd) { local $/; $out = <$ph>; close $ph }
        my $rc = $? >> 8;
        return (undef, 'abgebrochen') if $rc != 0;      # 1 nach -128
        $out = '' unless defined $out;
        $out =~ s/\s+$//;
        $out =~ s{/$}{};                                # POSIX path endet auf /
        return length($out) ? ($out, undef) : (undef, 'leer');
    }

    # Ein fehlendes Modul im gebuendelten Perl darf nicht den ganzen Request
    # toeten: sonst stirbt serve_client, der Socket geht kommentarlos zu und
    # der Browser zeigt nur "Failed to fetch". Fallback bleibt das Textfeld.
    my @r = eval { pick_folder_win($start) };
    if ($@) {
        my $e = $@; $e =~ s/\s+/ /g; $e =~ s/\s+\z//;
        return (undef, "Dialog nicht verfuegbar: $e");
    }
    return @r;
}

sub pick_folder_win {
    my ($start) = @_;
    # WIN-UNVERIFIED: -EncodedCommand liefert sauberes base64 auf stdout, und
    # das TopMost-Dummy-Formular holt den Dialog vor den Browser. Fallbacks:
    # (1) PowerShell in eine Datei in %TEMP% schreiben lassen, (2) pwsh.exe,
    # (3) das immer sichtbare Textfeld in der GUI.
    my $ps = <<'PS';
Add-Type -AssemblyName System.Windows.Forms
$s = ''
if ($env:RBD_START) { $s = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:RBD_START)) }
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = 'Ordner auswaehlen'
$d.ShowNewFolderButton = $true
if ($s -and (Test-Path -LiteralPath $s)) { $d.SelectedPath = $s }
$o = New-Object System.Windows.Forms.Form
# Der Besitzer MUSS gezeigt werden. TopMost auf einem nie gezeigten Form legt
# gar kein Fenster an, also erbt der Dialog weder WS_EX_TOPMOST noch einen
# Taskleisten-Eintrag: er oeffnet hinter dem Browser und ist unauffindbar.
# Opacity 0 haelt den Besitzer unsichtbar, ShowInTaskbar macht ihn auffindbar,
# falls Windows den Fokuswechsel verweigert (Foreground-Lock).
$o.Text = 'rename-by-date'
$o.FormBorderStyle = 'FixedToolWindow'
# CenterScreen zentriert auf dem Bildschirm, auf dem das Form zufaellig
# angelegt wird - bei mehreren Monitoren landet der Dialog dann irgendwo.
# Stattdessen den Schirm nehmen, auf dem der Mauszeiger steht.
$o.StartPosition = 'Manual'
$scr = [System.Windows.Forms.Screen]::FromPoint([System.Windows.Forms.Cursor]::Position)
$o.Left = $scr.WorkingArea.X + [int]($scr.WorkingArea.Width / 2)
$o.Top = $scr.WorkingArea.Y + [int]($scr.WorkingArea.Height / 2)
$o.Width = 1
$o.Height = 1
$o.Opacity = 0
$o.ShowInTaskbar = $true
$o.TopMost = $true
$o.Show()
$o.Activate()
$r = $d.ShowDialog($o)
$o.Dispose()
if ($r -ne [System.Windows.Forms.DialogResult]::OK) { exit 2 }
[Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($d.SelectedPath)))
exit 0
PS
    require MIME::Base64;
    my $enc = MIME::Base64::encode_base64(utf16le($ps), '');
    my $pwsh = ($ENV{SystemRoot} || 'C:\\Windows')
             . '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
    return (undef, 'PowerShell nicht gefunden') unless -e $pwsh;
    local $ENV{RBD_START} = MIME::Base64::encode_base64(
        Encode::encode('UTF-8', (defined $start ? $start : '')), '');
    my $out = `"$pwsh" -NoProfile -NoLogo -STA -ExecutionPolicy Bypass -EncodedCommand $enc 2>NUL`;
    my $rc = $? >> 8;
    return (undef, 'abgebrochen') if $rc == 2;
    return (undef, "PowerShell rc=$rc") unless $rc == 0;
    $out = '' unless defined $out;
    $out =~ s/\s+//g;
    return (undef, 'unerwartete Ausgabe') unless $out =~ m{^[A-Za-z0-9+/=]+$};
    my $p = Encode::encode('UTF-8',
              Encode::decode('UTF-8', MIME::Base64::decode_base64($out)));
    $p =~ s{[\\/]+$}{};
    return (length($p) ? ($p, undef) : (undef, 'leer'));
}

# --- Job-Zustandsmaschine ----------------------------------------------------
# Ohne fork muss der Scan in Haeppchen laufen, sonst antwortet /api/state
# 20 Sekunden lang nicht und der Nutzer klickt zweimal auf Start.
my $TICK_FILES = 50;      # ~0.7s pro Haeppchen bei 14 ms/Datei

sub job_reset {
    %JOB = (phase => 'idle', msg => '', files => [], rejected => [],
            tags => {}, cursor => 0, sessions => [], undated => []);
}

sub job_active {
    return 0 unless %JOB;
    return ($JOB{phase} || q{}) =~ m{^(?:enumerate|tags|copy|delete)$} ? 1 : 0;
}

sub job_start {
    my ($src, $recursive, $gap) = @_;
    return (0, 'Quellordner existiert nicht') unless defined $src && -d $src;
    job_reset();
    $JOB{phase}     = 'enumerate';
    $JOB{source}    = $src;
    $JOB{recursive} = $recursive ? 1 : 0;
    $JOB{gap}       = ($gap && $gap >= 1 && $gap <= 1440) ? $gap : 90;
    $JOB{started}   = time();
    $JOB{msg}       = 'Dateien suchen ...';
    return (1, undef);
}

sub job_tick {
    my $ph = $JOB{phase} || q{idle};

    # Executor-Phasen zuerst: sie bewegen Daten und duerfen nicht warten.
    if ($ph eq q{copy})   { return copy_tick() }
    if ($ph eq q{delete}) { return delete_tick() }


    if ($ph eq 'enumerate') {
        my ($files, $rejected) = enumerate($JOB{source}, $JOB{recursive});
        $JOB{files}    = $files;
        $JOB{rejected} = $rejected;
        if (!@$files) {
            $JOB{phase} = 'ready';
            $JOB{msg}   = 'Keine Mediendateien gefunden.';
            return;
        }
        $JOB{phase}  = 'tags';
        $JOB{cursor} = 0;
        $JOB{msg}    = 'Aufnahmezeiten lesen ...';
        return;
    }

    if ($ph eq 'tags') {
        my $files = $JOB{files};
        my $from  = $JOB{cursor};
        my $to    = $from + $TICK_FILES - 1;
        $to = $#$files if $to > $#$files;
        my @slice = @$files[$from .. $to];
        my $part  = read_tags(\@slice);
        $JOB{tags}{$_} = $part->{$_} for keys %$part;
        $JOB{cursor} = $to + 1;
        if ($JOB{cursor} > $#$files) {
            my ($sess, $undated) = build_sessions($JOB{files}, $JOB{tags}, $JOB{gap});
            $JOB{sessions} = $sess;
            $JOB{undated}  = $undated;
            $JOB{phase}    = 'ready';
            $JOB{msg}      = sprintf('%d Dateien, %d Sessions', scalar @$files, scalar @$sess);
        }
        return;
    }
}

# Zustand fuer die GUI - nur was die Seite braucht, keine 1479 Pfade.
sub job_state {
    my $files = $JOB{files} || [];
    my @sess;
    for my $i (0 .. $#{ $JOB{sessions} || [] }) {
        my $s = $JOB{sessions}[$i];
        push @sess, {
            idx      => $i + 1,
            n        => $s->{n},
            date     => $s->{date},
            from     => substr($s->{items}[0]{name}, 0, 16),
            to       => substr($s->{items}[-1]{name}, 11, 5),
            hours    => sprintf('%.1f', ($s->{last} - $s->{first}) / 3600),
            small    => ($s->{small}    ? \1 : \0),
            isolated => ($s->{isolated} ? \1 : \0),
            gap_next => ($i < $#{ $JOB{sessions} }
                         ? sprintf('%.1f', ($JOB{sessions}[$i+1]{first} - $s->{last}) / 3600)
                         : undef),
        };
    }
    my $total = scalar @$files;
    my $prog  = ($JOB{phase} || '') eq 'tags' && $total
                ? int(100 * ($JOB{cursor} || 0) / $total) : undef;
    return {
        phase     => ($JOB{phase} || 'idle'),
        msg       => ($JOB{msg} || ''),
        source    => ($JOB{source} || ''),
        recursive => ($JOB{recursive} ? \1 : \0),
        gap       => ($JOB{gap} || 90),
        total     => $total,
        scanned   => ($JOB{cursor} || 0),
        progress  => $prog,
        sessions  => \@sess,
        undated   => scalar @{ $JOB{undated} || [] },
        exec      => exec_state(),
        rejected  => [ map { { path => $_->[0], why => $_->[1] } } @{ $JOB{rejected} || [] } ],
    };
}

# --- Routing -----------------------------------------------------------------
sub route {
    my ($cl, $method, $path, $query, $post) = @_;

    if ($method eq 'GET' && ($path eq '/' || $path eq '/index.html')) {
        return respond($cl, '200 OK', 'text/html; charset=utf-8', page_html());
    }
    if ($method eq 'GET' && $path eq '/api/state') {
        return respond_json($cl, job_state());
    }
    if ($method eq 'GET' && $path eq '/api/volumes') {
        return respond_json($cl, { volumes => list_volumes() });
    }
    if ($method eq 'POST' && $path eq '/api/scan') {
        my ($ok, $why) = job_start($post->{source}, $post->{recursive}, 0 + ($post->{gap} || 90));
        return respond_json($cl, { ok => ($ok ? \1 : \0), error => $why }, $ok ? '200 OK' : '400 Bad Request');
    }
    if ($method eq 'POST' && $path eq '/api/cancel') {
        job_reset();
        $JOB{msg} = 'abgebrochen';
        return respond_json($cl, { ok => \1 });
    }
    if ($method eq 'POST' && $path eq '/api/pick') {
        # Der Dialog blockiert diesen Single-Thread-Server, solange er offen
        # ist. Das ist in Ordnung - fetch() hat keinen Default-Timeout - aber
        # die GUI muss "warte auf Dialog" anzeigen und darf nicht nachfeuern.
        my ($p, $err) = pick_folder($post->{start});
        return respond_json($cl, { path => $p, error => $err });
    }
    if ($method eq 'POST' && $path eq '/api/preflight') {
        my @picked = grep { /^\d+$/ } split(/,/, ($post->{picked} || ''));
        my $r = preflight({
            target => $post->{target},
            event  => $post->{event},
            dcim   => ($post->{dcim} ? 1 : 0),
            picked => \@picked,
        });
        return respond_json($cl, $r, ($r->{error} ? '400 Bad Request' : '200 OK'));
    }
    if ($method eq 'POST' && $path eq '/api/copy') {
        my ($ok, $why) = copy_start();
        return respond_json($cl, { ok => ($ok ? \1 : \0), error => $why },
                            $ok ? '200 OK' : '400 Bad Request');
    }
    if ($method eq 'POST' && $path eq '/api/delete') {
        my ($ok, $why) = delete_start();
        return respond_json($cl, { ok => ($ok ? \1 : \0), error => $why },
                            $ok ? '200 OK' : '400 Bad Request');
    }
    if ($method eq 'POST' && $path eq '/api/reveal') {
        my ($ok, $err) = reveal_folder($post->{path});
        return respond_json($cl, { ok => ($ok ? \1 : \0), error => $err });
    }
    if ($method eq 'POST' && $path eq '/api/quit') {
        $QUIT = 1;
        return respond_json($cl, { ok => \1 });
    }
    return respond($cl, '404 Not Found', 'text/plain; charset=utf-8', 'nicht gefunden');
}

# --- Zielordner im Dateimanager oeffnen --------------------------------------
sub reveal_folder {
    my ($dir) = @_;
    return (0, 'Pfad fehlt') unless defined $dir && length $dir;
    return (0, 'kein Verzeichnis') unless -d $dir;
    if (!$IS_WIN) {
        # 'open <dir>' zeigt den INHALT; 'open -R' waehlt den Ordner im
        # Elternfenster aus - das waere die falsche Ansicht. Kein -g: Finder
        # SOLL nach vorn kommen, das ist die visuelle Uebergabe.
        my $rc = system('/usr/bin/open', '--', $dir);
        return $rc == 0 ? (1, undef) : (0, "open rc=" . ($rc >> 8));
    }
    # WIN-UNVERIFIED: ShellExecuteW in-process. 'ShellExecute' ohne W waere
    # falsch - Win32::API haengt anhand IsUnicode() automatisch A oder W an,
    # und Strawberry ist ein Non-Unicode-Build.
    my $done = eval {
        require Win32::API;
        my $se = Win32::API->new('shell32', 'ShellExecuteW', 'NPPPPI', 'N')
            or die "Prototyp fehlgeschlagen\n";
        my $w = sub { utf16le(Encode::decode('UTF-8', $_[0])) . "\0\0" };
        my $r = $se->Call(0, $w->('open'), $w->($dir), 0, 0, 1);
        die "ShellExecuteW=$r\n" unless $r > 32;
        1;
    };
    return (1, undef) if $done;
    # Fallback: explorer.exe. Sein Exit-Code ist auch bei ERFOLG 1, darf also
    # nie geprueft werden. Backslash am Ende strippen: sonst escapt er das
    # schliessende Anfuehrungszeichen.
    my $d = $dir; $d =~ s{\\+$}{};
    system(qq{explorer.exe "$d"});
    return (1, 'ueber explorer.exe (Status nicht pruefbar)');
}

# --- Browser oeffnen ---------------------------------------------------------
sub open_browser {
    my ($url) = @_;
    if (!$IS_WIN) { return system('/usr/bin/open', $url) == 0 }
    # WIN-UNVERIFIED: 'start' ist ein cmd-Builtin, kein .exe - die Listenform
    # von system() scheitert. Das leere "" belegt den Fenstertitel-Slot, sonst
    # wuerde die URL als Titel interpretiert. Die URL bleibt bewusst auf
    # [A-Za-z0-9:/?=._-]: ein '%' wuerde Perl ueber cmd routen, das %VAR%
    # expandiert. Fallback: ShellExecuteW wie in reveal_folder.
    return system(qq{start "" "$url"}) == 0;
}

# --- Ereignisschleife --------------------------------------------------------
sub run_server {
    $| = 1;                                # ungepuffert: sonst sieht der Nutzer
                                           # im Terminal minutenlang nichts
    $SIG{PIPE} = 'IGNORE';                 # Browser-Tab zu -> kein Abbruch

    $SRV = IO::Socket::INET->new(
        LocalAddr => '127.0.0.1',          # NIE 0.0.0.0: das oeffnet ins LAN
        LocalPort => 0,                    # ephemer: zwei Karten parallel moeglich
        Proto     => 'tcp',
        Listen    => 64,
        ReuseAddr => 1,
    ) or die "Socket: $!\n";
    $PORT  = $SRV->sockport;
    $TOKEN = make_token();
    job_reset();
    $LAST_HIT = time();

    my $url = "http://127.0.0.1:$PORT/?t=$TOKEN";
    print "rename-by-date $VERSION\n";
    print "  GUI:  $url\n";
    print "  Beenden: Tab schliessen, oder hier Strg-C\n\n";
    if ($OPT{nobrowser}) {
        print "  (Browser nicht geoeffnet: --no-browser)\n";
    } elsif (!open_browser($url)) {
        print "  (Browser nicht automatisch geoeffnet - URL oben kopieren)\n";
    }

    my $fd = fileno($SRV);
    while (!$QUIT) {
        my $rin = '';
        vec($rin, $fd, 1) = 1;
        # Aktiver Job -> Timeout 0, damit zwischen zwei Haeppchen sofort
        # wieder Requests bedient werden. Sonst 0.25s Ruhe.
        my $timeout = job_active() ? 0 : 0.25;
        my $nfound  = select(my $rout = $rin, undef, undef, $timeout);

        if ($nfound && $nfound > 0 && vec($rout, $fd, 1)) {
            if (my $cl = $SRV->accept) {
                $RESPONDED = 0;
                eval { serve_client($cl); 1 } or do {
                    my $e = $@ || 'unbekannt';
                    print "  Fehler beim Bedienen: $e";
                    # Nie kommentarlos schliessen: sonst sieht der Nutzer im
                    # Browser nur "Failed to fetch", waehrend der echte Grund
                    # allein in diesem Fenster steht.
                    unless ($RESPONDED) {
                        my $m = $e; $m =~ s/\s+/ /g; $m =~ s/\s+\z//;
                        eval { respond($cl, '500 Internal Server Error',
                                       'text/plain; charset=utf-8', $m); 1 };
                    }
                };
                close $cl;
            }
        }

        job_tick() if job_active();

        # Watchdog: nur im Ruhezustand. Ein laufender Job darf NICHT abgewuergt
        # werden, nur weil der Browser gerade nicht pollt.
        if (!job_active() && defined $LAST_HIT && time() - $LAST_HIT > 900) {
            print "  15 min ohne Zugriff - beende.\n";
            last;
        }
    }
    close $SRV if $SRV;
    print "beendet.\n";
    return 0;
}

# --- Die Seite: eine Datei, CSS und JS inline --------------------------------
sub page_html {
    my $html = <<'HTML';
<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>rename-by-date</title>
<style>
:root{
  --bg:#f7f7f5; --panel:#fff; --ink:#1a1a18; --dim:#6b6b66; --line:#e0e0dc;
  --accent:#1f6feb; --accent-ink:#fff; --warn:#8a5a00; --warn-bg:#fff6e0;
  --ok:#1a7f4b; --bad:#b42318; --mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){
  --bg:#16171a; --panel:#1e2024; --ink:#e8e8e4; --dim:#9a9a94; --line:#2f3237;
  --accent:#4c8dff; --accent-ink:#0b1220; --warn:#e0b060; --warn-bg:#2a2410;
  --ok:#4ec98a; --bad:#ff6b5e;
}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);
  font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:24px}
.wrap{max-width:980px;margin:0 auto}
h1{font-size:20px;margin:0 0 2px;font-weight:650;letter-spacing:-.01em}
.sub{color:var(--dim);font-size:13px;margin-bottom:22px;font-family:var(--mono)}
.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;
  padding:16px 18px;margin-bottom:14px}
.card h2{font-size:13px;text-transform:uppercase;letter-spacing:.06em;
  color:var(--dim);margin:0 0 12px;font-weight:650}
label{display:block;font-size:13px;color:var(--dim);margin-bottom:4px}
input[type=text],input[type=number]{width:100%;padding:8px 10px;border:1px solid var(--line);
  border-radius:6px;background:var(--bg);color:var(--ink);font-family:var(--mono);font-size:13px}
input[type=number]{width:88px}
.row{display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap}
.row>.grow{flex:1;min-width:240px}
button{padding:8px 14px;border:1px solid var(--line);border-radius:6px;background:var(--panel);
  color:var(--ink);font-size:13px;cursor:pointer;font-weight:550}
button:hover:not(:disabled){border-color:var(--accent)}
button:disabled{opacity:.45;cursor:default}
button.primary{background:var(--accent);color:var(--accent-ink);border-color:var(--accent)}
.checks{display:flex;gap:18px;align-items:center;margin-top:12px;flex-wrap:wrap}
.checks label{display:flex;gap:6px;align-items:center;margin:0;color:var(--ink);font-size:13px;cursor:pointer}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line)}
th{color:var(--dim);font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.05em}
td.num,th.num{text-align:right;font-family:var(--mono)}
tr.pick{cursor:pointer}
tr.pick:hover td{background:var(--bg)}
.tag{display:inline-block;padding:1px 7px;border-radius:20px;font-size:11px;
  font-weight:600;border:1px solid var(--line);color:var(--dim)}
.tag.dcim{color:var(--ok);border-color:var(--ok)}
.tag.ro{color:var(--bad);border-color:var(--bad)}
.tag.small{color:var(--warn);border-color:var(--warn)}
.bar{height:6px;background:var(--line);border-radius:99px;overflow:hidden;margin:10px 0 6px}
.bar>i{display:block;height:100%;background:var(--accent);width:0;transition:width .2s}
.note{font-size:12px;color:var(--dim);margin-top:8px}
.warnbox{background:var(--warn-bg);border:1px solid var(--warn);color:var(--warn);
  padding:10px 12px;border-radius:8px;font-size:13px;margin-top:12px}
.sess{border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin-bottom:8px;
  display:flex;gap:12px;align-items:center}
.sess.off{opacity:.5}
.sess .span{font-family:var(--mono);font-size:13px}
.sess .meta{color:var(--dim);font-size:12px}
.gap{text-align:center;color:var(--dim);font-size:11px;font-family:var(--mono);margin:-4px 0 8px}
.mono{font-family:var(--mono)}
.right{margin-left:auto}
.hide{display:none}
footer{margin-top:20px;display:flex;gap:10px;align-items:center}
</style>
</head>
<body>
<div class="wrap">
  <h1>rename-by-date</h1>
  <div class="sub" id="hdr">wird geladen ...</div>

  <div class="card">
    <h2>Laufwerke</h2>
    <table id="vols"><thead><tr>
      <th>Pfad</th><th class="num">frei</th><th>Status</th>
    </tr></thead><tbody></tbody></table>
    <div class="note">Beide Karten heissen <span class="mono">LUMIX</span> und die
      Mountpunkte tauschen beim Ein- und Ausstecken. Zeile anklicken uebernimmt
      den Pfad als Quelle &mdash; die Zahlen sind das verlaessliche
      Unterscheidungsmerkmal, nicht der Name.</div>
  </div>

  <div class="card">
    <h2>Quelle</h2>
    <div class="row">
      <div class="grow">
        <label for="src">Ordner mit den Aufnahmen</label>
        <input type="text" id="src" placeholder="/Volumes/LUMIX/DCIM" spellcheck="false">
      </div>
      <button id="pick">Durchsuchen &hellip;</button>
    </div>
    <div class="checks">
      <label><input type="checkbox" id="rec" checked> Unterordner einbeziehen</label>
      <label>Sessions trennen ab <input type="number" id="gap" value="90" min="1" max="1440"> min Luecke</label>
      <button class="primary right" id="scan">Einlesen</button>
    </div>
    <div id="pickwait" class="warnbox hide">Ein Ordner-Dialog ist offen &mdash;
      bitte dort auswaehlen oder abbrechen. Falls kein Fenster zu sehen ist:
      in der Taskleiste bzw. im Dock nachsehen.</div>
  </div>

  <div class="card hide" id="progcard">
    <h2>Fortschritt</h2>
    <div id="pmsg" class="mono">&nbsp;</div>
    <div class="bar"><i id="pbar"></i></div>
    <div class="note" id="pdetail"></div>
    <button id="cancel">Abbrechen</button>
  </div>

  <div class="card hide" id="sesscard">
    <h2>Sessions</h2>
    <div id="sesslist"></div>
    <div id="sessnote" class="note"></div>
  </div>

  <div class="card hide" id="targetcard">
    <h2>Ziel</h2>
    <div class="row">
      <div class="grow">
        <label for="tgt">Uebergeordneter Ordner (der Event-Ordner wird darin angelegt)</label>
        <input type="text" id="tgt" placeholder="~/Pictures" spellcheck="false">
      </div>
      <button id="pickt">Durchsuchen &hellip;</button>
    </div>
    <div class="row" style="margin-top:10px">
      <div class="grow">
        <label for="ev">Eventname</label>
        <input type="text" id="ev" placeholder="Let it Roll" spellcheck="false">
      </div>
    </div>
    <div class="checks">
      <label><input type="checkbox" id="dcim" checked> Dateien in einen
        <span class="mono">DCIM</span>-Unterordner legen</label>
    </div>
    <div class="note">Ergebnis: <span class="mono" id="preview">&mdash;</span></div>
    <div class="row" style="margin-top:14px">
      <button id="pre">Pruefen</button>
      <button class="primary" id="copy" disabled>Kopieren</button>
      <button id="reveal" disabled>Zielordner oeffnen</button>
      <button id="del" disabled>Originale loeschen</button>
    </div>
    <table id="checks" class="hide"><tbody></tbody></table>
    <div id="execprog" class="hide">
      <div class="bar"><i id="cbar"></i></div>
      <div class="note" id="cdetail"></div>
    </div>
    <div id="execmsg" class="note"></div>
    <div id="execfails" class="warnbox hide"></div>
  </div>

  <footer>
    <button id="quit">Beenden</button>
    <span class="note" id="err"></span>
  </footer>
</div>
<script>
(function(){
  var T = new URLSearchParams(location.search).get('t') || '';
  var poll = null, picking = false;
  var $ = function(id){ return document.getElementById(id); };

  function api(path, body){
    var o = { method: body ? 'POST' : 'GET', headers: {} };
    if (body){
      body.t = T;
      o.headers['Content-Type'] = 'application/x-www-form-urlencoded';
      o.body = Object.keys(body).map(function(k){
        return encodeURIComponent(k) + '=' + encodeURIComponent(body[k] == null ? '' : body[k]);
      }).join('&');
      path = path;
    } else {
      path += (path.indexOf('?') < 0 ? '?' : '&') + 't=' + encodeURIComponent(T);
    }
    return fetch(path, o).then(function(r){
      if (!r.ok) return r.text().then(function(t){ throw new Error(r.status + ' ' + t); });
      return r.json();
    });
  }
  function fail(e){ $('err').textContent = 'Fehler: ' + (e && e.message ? e.message : e); }

  function gb(n){
    if (n == null) return '?';
    return n >= 1e9 ? (n/1e9).toFixed(1) + ' GB' : Math.round(n/1e6) + ' MB';
  }

  function loadVols(){
    api('/api/volumes').then(function(d){
      var tb = $('vols').querySelector('tbody');
      tb.innerHTML = '';
      (d.volumes || []).forEach(function(v){
        var tr = document.createElement('tr');
        tr.className = 'pick';
        var tags = '';
        if (v.hasdcim) tags += '<span class="tag dcim">DCIM</span> ';
        if (!v.writable) tags += '<span class="tag ro">schreibgeschuetzt</span> ';
        tr.innerHTML = '<td class="mono">' + v.path + '</td>' +
                       '<td class="num">' + gb(v.free) + '</td>' +
                       '<td>' + (tags || '<span class="note">&mdash;</span>') + '</td>';
        tr.onclick = function(){
          $('src').value = v.hasdcim ? v.path + (v.path.slice(-1) === '/' ? '' : '/') + 'DCIM' : v.path;
          updatePreview();
        };
        tb.appendChild(tr);
      });
    }).catch(fail);
  }

  function pickInto(inputId){
    if (picking) return;
    picking = true;
    $('pickwait').classList.remove('hide');
    api('/api/pick', { start: $(inputId).value || '' }).then(function(d){
      if (d.path) { $(inputId).value = d.path; updatePreview(); }
      else if (d.error && d.error !== 'abgebrochen') fail(d.error);
    }).catch(fail).then(function(){
      picking = false;
      $('pickwait').classList.add('hide');
    });
  }

  function updatePreview(){
    var t = ($('tgt').value || '').replace(/[\/\\]+$/, '');
    var ev = ($('ev').value || '').trim();
    var st = window.__state || {};
    // Datum kommt aus der fruehesten AUSGEWAEHLTEN Session, nicht aus der
    // ersten - ein mehrtaegiges Festival wird ueber mehrere Sessions vergeben,
    // und der Ordnername traegt den Anfangstag der Auswahl.
    var picked = [], nfiles = 0;
    (st.sessions || []).forEach(function(s){
      var cb = document.querySelector('#sesslist input[data-s="' + s.idx + '"]');
      if (!cb || cb.checked) { picked.push(s); nfiles += s.n; }
    });
    var date = picked.length
      ? picked.map(function(s){ return s.date; }).sort()[0]
      : 'JJJJ-MM-TT';
    var name = date + (ev ? ' - ' + ev : ' - <Eventname>');
    var sep = t.indexOf('\\') >= 0 ? '\\' : '/';
    $('preview').textContent = (t || '<Zielordner>') + sep + name +
                               ($('dcim').checked ? sep + 'DCIM' : '') + sep +
                               '   ' + nfiles + ' Dateien aus ' + picked.length +
                               ' Session' + (picked.length === 1 ? '' : 's');
  }

  function renderSessions(st){
    var box = $('sesslist');
    box.innerHTML = '';
    (st.sessions || []).forEach(function(s){
      var d = document.createElement('div');
      d.className = 'sess';
      var tags = '';
      if (s.small)    tags += ' <span class="tag small">klein</span>';
      if (s.isolated) tags += ' <span class="tag small">isoliert</span>';
      d.innerHTML =
        '<input type="checkbox" checked data-s="' + s.idx + '">' +
        '<div><div class="span">S' + s.idx + '&nbsp; ' + s.from + ' &rarr; ' + s.to + '</div>' +
        '<div class="meta">' + s.n + ' Datei' + (s.n === 1 ? '' : 'en') +
        ' &middot; ' + s.hours + ' h' + tags + '</div></div>';
      var cb = d.querySelector('input');
      cb.onchange = function(){ d.classList.toggle('off', !cb.checked); updatePreview(); };
      box.appendChild(d);
      if (s.gap_next != null){
        var g = document.createElement('div');
        g.className = 'gap';
        g.textContent = '· · ·  Luecke ' + s.gap_next + ' h  · · ·';
        box.appendChild(g);
      }
    });
    var n = [];
    if (st.undated) n.push(st.undated + ' Datei(en) ohne Aufnahmedatum (eigener Eimer, keine Session)');
    if (st.rejected && st.rejected.length) n.push(st.rejected.length + ' Datei(en) uebersprungen');
    n.push('Kleine Sessions werden nur markiert, nie automatisch weggelassen: '
         + 'die Lueckenerkennung erzeugt kleine Sessions aus echten Drehtagen.');
    $('sessnote').innerHTML = n.join('<br>');
  }

  function render(st){
    window.__state = st;
    $('hdr').textContent = 'lokal auf 127.0.0.1 · ' + st.phase +
      (st.total ? ' · ' + st.total + ' Dateien' : '');
    // scanning: nur Einlesen. busy: JEDE laufende Phase - auch copy/delete,
    // sonst stoppt das Polling und die Fortschrittsanzeige friert ein,
    // waehrend im Hintergrund munter weiterkopiert wird.
    var scanning = (st.phase === 'enumerate' || st.phase === 'tags');
    var busy = scanning || st.phase === 'copy' || st.phase === 'delete';
    $('progcard').classList.toggle('hide', !scanning);
    $('scan').disabled = busy;
    if (scanning){
      $('pmsg').textContent = st.msg || '';
      $('pbar').style.width = (st.progress == null ? 3 : st.progress) + '%';
      $('pdetail').textContent = st.total ? (st.scanned + ' / ' + st.total) : '';
    }
    // Karten bleiben sichtbar, sobald Sessions existieren - NICHT an
    // phase==='ready' haengen: waehrend copy/delete wuerde sonst alles
    // verschwinden, samt Fortschrittsanzeige.
    var haveSess = !!(st.sessions && st.sessions.length);
    $('sesscard').classList.toggle('hide', !haveSess);
    $('targetcard').classList.toggle('hide', !haveSess);
    if (haveSess){
      // Nur neu zeichnen, wenn sich die Daten wirklich geaendert haben - sonst
      // setzt jeder Poll waehrend des Kopierens die Auswahl zurueck.
      var sig = st.sessions.map(function(s){ return s.idx + ':' + s.n; }).join(',');
      if (sig !== window.__sesssig){ window.__sesssig = sig; renderSessions(st); }
      updatePreview();
    } else if (st.phase === 'ready'){
      $('sessnote').textContent = st.msg || '';
    }
    renderExec(st);
    if (!busy && poll){ clearInterval(poll); poll = null; }
  }

  // ---- Executor -----------------------------------------------------------
  function pickedList(){
    return Array.prototype.slice
      .call(document.querySelectorAll('#sesslist input[data-s]'))
      .filter(function(c){ return c.checked; })
      .map(function(c){ return c.getAttribute('data-s'); }).join(',');
  }

  function renderChecks(r){
    var tb = $('checks').querySelector('tbody');
    tb.innerHTML = '';
    (r.checks || []).forEach(function(c){
      var tr = document.createElement('tr');
      tr.innerHTML = '<td style="width:28px">' +
        (c.ok ? '<span class="tag dcim">ok</span>' : '<span class="tag ro">!</span>') +
        '</td><td>' + c.name + '</td><td class="note">' + (c.detail || '') + '</td>';
      tb.appendChild(tr);
    });
    $('checks').classList.remove('hide');
    var blocked = (r.blockers || []).length > 0;
    $('copy').disabled = blocked;
    $('execmsg').textContent = blocked
      ? 'Blockiert: ' + r.blockers.join(' | ')
      : r.ncopy + ' Datei(en) zu kopieren' +
        (r.nskip ? ', ' + r.nskip + ' schon vorhanden' : '') +
        '  ->  ' + r.target;
  }

  var delArmed = false;
  function disarmDelete(){
    delArmed = false;
    $('del').textContent = 'Originale loeschen';
    $('del').classList.remove('primary');
  }

  function renderExec(st){
    var e = st.exec;
    if (!e){ $('execprog').classList.add('hide'); return; }
    var copying  = (st.phase === 'copy');
    var deleting = (st.phase === 'delete');
    $('execprog').classList.toggle('hide', !(copying || deleting));
    if (copying){
      $('cbar').style.width = e.percent + '%';
      $('cdetail').textContent = e.done_files + ' / ' + (e.ncopy + e.nskip) +
        ' Dateien · ' + gb(e.done_bytes) + ' / ' + gb(e.bytes) +
        ' · ' + e.verified + ' verifiziert';
    }
    if (deleting){
      $('cbar').style.width = '100%';
      $('cdetail').textContent = e.deleted + ' geloescht, ' + e.kept + ' behalten';
    }
    $('pre').disabled    = copying || deleting;
    $('copy').disabled   = copying || deleting || st.phase === 'copied' || st.phase === 'done';
    $('reveal').disabled = !(st.phase === 'copied' || st.phase === 'done');
    $('del').disabled    = !e.can_delete;
    if (!e.can_delete) disarmDelete();

    if (st.phase === 'copied' || st.phase === 'done'){
      $('execmsg').textContent = st.msg || '';
    }
    var probs = (e.fails || []).map(function(f){ return f.name + ': ' + f.detail; })
                  .concat(e.del_errors || []);
    $('execfails').classList.toggle('hide', probs.length === 0);
    if (probs.length){
      $('execfails').innerHTML = (e.nfails ? e.nfails + ' Fehler' : 'Hinweise') +
        ':<br>' + probs.join('<br>');
    }
  }

  $('pre').onclick = function(){
    $('err').textContent = '';
    api('/api/preflight', { target: $('tgt').value, event: $('ev').value,
                            dcim: $('dcim').checked ? 1 : 0,
                            picked: pickedList() }).then(function(r){
      if (r.error){ $('execmsg').textContent = r.error; $('copy').disabled = true; return; }
      renderChecks(r);
    }).catch(fail);
  };

  $('copy').onclick = function(){
    api('/api/copy', {}).then(function(d){
      if (d.error) return fail(d.error);
      if (!poll) poll = setInterval(tick, 400);
      tick();
    }).catch(fail);
  };

  $('reveal').onclick = function(){
    var e = (window.__state || {}).exec;
    if (!e) return;
    api('/api/reveal', { path: e.target }).then(function(d){
      if (d.error) $('execmsg').textContent = 'Hinweis: ' + d.error;
    }).catch(fail);
  };

  // Zwei-Klick-Bestaetigung statt window.confirm: ein Modal blockiert die
  // Seite, und dieser Knopf loescht Originale.
  $('del').onclick = function(){
    if (!delArmed){
      delArmed = true;
      $('del').textContent = 'Wirklich loeschen? Nochmal klicken';
      $('del').classList.add('primary');
      setTimeout(disarmDelete, 6000);
      return;
    }
    disarmDelete();
    api('/api/delete', {}).then(function(d){
      if (d.error) return fail(d.error);
      if (!poll) poll = setInterval(tick, 400);
      tick();
    }).catch(fail);
  };

  function tick(){ api('/api/state').then(render).catch(fail); }

  $('pick').onclick  = function(){ pickInto('src'); };
  $('pickt').onclick = function(){ pickInto('tgt'); };
  $('tgt').oninput   = updatePreview;
  $('ev').oninput    = updatePreview;
  $('dcim').onchange = updatePreview;

  $('scan').onclick = function(){
    $('err').textContent = '';
    api('/api/scan', { source: $('src').value, recursive: $('rec').checked ? 1 : 0,
                       gap: $('gap').value }).then(function(d){
      if (d.error) return fail(d.error);
      if (!poll) poll = setInterval(tick, 400);
      tick();
    }).catch(fail);
  };
  $('cancel').onclick = function(){ api('/api/cancel', {}).then(tick).catch(fail); };
  $('quit').onclick = function(){
    api('/api/quit', {}).then(function(){
      document.body.innerHTML = '<div class="wrap"><h1>beendet</h1>' +
        '<div class="sub">Das Fenster kann geschlossen werden.</div></div>';
    }).catch(function(){ document.body.innerHTML = '<div class="wrap"><h1>beendet</h1></div>'; });
  };

  loadVols();
  tick();
})();
</script>
</body>
</html>
HTML
    return $html;
}


# ============================================================================
# EXECUTOR - Sicherheitsschicht
# ============================================================================
# Ab hier werden Dateien geschrieben. Jede Pruefung hier existiert, weil ihr
# Fehlen in der Recherche zu nachgewiesenem Datenverlust gefuehrt hat.

use Fcntl qw(O_WRONLY O_CREAT O_EXCL);
# Fcntl ist in beiden Perls vorhanden (macOS System-Perl und
# win/exiftool_files/lib/Fcntl.pm + auto/Fcntl/Fcntl.xs.dll, geprueft).
# O_EXCL ist nicht optional: es ist der Unterschied zwischen "scheitert laut"
# und "ueberschreibt still". Ein Zwei-Karten-Import in denselben Event-Ordner
# hat in der Recherche genau so eine Datei verloren - 2 rein, 1 drin, Exit 0.

# --- Identitaet --------------------------------------------------------------
# Stringvergleich von Pfaden ist unbrauchbar: macOS-exFAT liefert aus readdir
# NFD, auch wenn der Name als NFC geschrieben wurde; APFS liefert NFC. Und
# Unicode::Normalize fehlt im Windows-Bundle. (dev,ino) ist immun gegen
# Normalisierung, Gross-/Kleinschreibung, Symlinks und Schraegstriche am Ende.
sub ident {
    my ($p) = @_;
    return undef unless defined $p;
    my @st = stat($p);
    return @st ? "$st[0]:$st[1]" : undef;
}

# Liegt $child in $parent (oder ist es dasselbe Verzeichnis)?
sub is_inside {
    my ($child, $parent) = @_;
    my $pid = ident($parent);
    return 0 unless defined $pid;
    my $d = abs_path($child);
    return 0 unless defined $d;
    for my $i (0 .. 40) {
        my $cid = ident($d);
        return 1 if defined $cid && $cid eq $pid;
        my $up = abs_path(File::Spec->catdir($d, File::Spec->updir));
        last unless defined $up;
        last if $up eq $d;                 # Wurzel erreicht
        $d = $up;
    }
    return 0;
}

# Naechster existierender Vorfahre - dort wird die Schreibprobe gemacht, wenn
# der Zielordner noch nicht existiert.
sub existing_ancestor {
    my ($p) = @_;
    my $d = $p;
    for my $i (0 .. 40) {
        return $d if -d $d;
        my ($v, $dir) = File::Spec->splitpath($d);
        my $up = File::Spec->catpath($v, $dir, '');
        $up =~ s{[\\/]+$}{};
        last if !length($up) || $up eq $d;
        $d = $up;
    }
    return undef;
}

# --- Namensvalidierung -------------------------------------------------------
# macOS schreibt Windows-unzulaessige Namen ohne Murren auf exFAT: 'co:lon.jpg',
# 'trail .jpg', 'dot.' wurden in der Recherche alle erfolgreich angelegt. Der
# Eventname ist Freitext - der gefaehrlichere Fall ist also nicht unser
# generierter Dateiname, sondern der Ordner, den der Nutzer tippt.
my @WIN_RESERVED = qw(CON PRN AUX NUL COM1 COM2 COM3 COM4 COM5 COM6 COM7 COM8
                      COM9 LPT1 LPT2 LPT3 LPT4 LPT5 LPT6 LPT7 LPT8 LPT9);
sub validate_component {
    my ($name) = @_;
    return 'leer' unless defined $name && length $name;
    return 'enthaelt Schraegstrich'      if $name =~ m{[/\\]};
    return 'enthaelt < > : " | ? *'      if $name =~ m{[<>:"|?*]};
    return 'enthaelt Steuerzeichen'      if $name =~ /[\x00-\x1F]/;
    return 'endet auf Punkt oder Space'  if $name =~ /[ .]$/;
    my ($stem) = $name =~ /^([^.]*)/;
    return "reservierter Windows-Name ($stem)"
        if grep { uc($stem) eq $_ } @WIN_RESERVED;
    return undef;
}

# --- Schreibprobe ------------------------------------------------------------
# Perls -w prueft nur stat-Modusbits. Auf noowners-exFAT meldet jede Datei 0700
# und gehoert dir, also liefert -w TRUE auf einem read-only gemounteten Volume.
# Zusaetzlich: Defenders Controlled Folder Access blockiert Schreibvorgaenge
# nach Bilder/Dokumente/Desktop mit einer nichtssagenden Fehlermeldung - die
# Probe faengt das ab, bevor 1479 Dateien einzeln scheitern.
sub write_probe {
    my ($dir) = @_;
    return (0, 'Verzeichnis existiert nicht') unless defined $dir && -d $dir;
    my $p = File::Spec->catfile($dir, ".rbd_probe_$$");
    unlink $p if -e $p;
    my $fh;
    unless (sysopen($fh, $p, O_WRONLY | O_CREAT | O_EXCL)) {
        my $e = "$!";
        my $hint = '';
        if ($IS_WIN && $e =~ /permission|denied|zugriff/i) {
            $hint = ' - moeglicherweise blockiert Windows Controlled Folder Access '
                  . 'diesen Ordner. Anderen Ordner waehlen, oder perl.exe und '
                  . 'exiftool.exe in den erlaubten Apps eintragen.';
        } elsif ($e =~ /read-only|nur.?lesen/i) {
            $hint = ' - Volume ist read-only gemountet. Karte auswerfen und neu '
                  . 'einstecken; falls es bleibt: fsck_exfat.';
        }
        return (0, "nicht beschreibbar: $e$hint");
    }
    print $fh 'x';
    close $fh;
    unlink $p;
    return (1, undef);
}

# --- Preflight ---------------------------------------------------------------
# Berechnet den vollstaendigen Plan und alle Vorbedingungen, OHNE etwas zu
# schreiben. Erst wenn hier nichts blockiert, wird der Kopieren-Knopf aktiv.
sub preflight {
    my ($opt) = @_;         # {target, event, dcim, picked => [idx,...]}
    my @checks;
    my @blockers;
    my $add = sub {
        my ($name, $ok, $detail, $hard) = @_;
        push @checks, { name => $name, ok => ($ok ? \1 : \0), detail => $detail };
        push @blockers, "$name: $detail" if !$ok && $hard;
        return $ok;
    };

    return { error => 'Kein Scan vorhanden - erst einlesen.' }
        unless ($JOB{phase} || '') eq 'ready' && @{ $JOB{sessions} || [] };

    # --- Auswahl -------------------------------------------------------------
    my %want = map { $_ => 1 } @{ $opt->{picked} || [] };
    my @items;
    my $earliest;
    for my $i (0 .. $#{ $JOB{sessions} }) {
        next unless $want{ $i + 1 };
        my $s = $JOB{sessions}[$i];
        push @items, @{ $s->{items} };
        $earliest = $s->{date} if !defined $earliest || $s->{date} lt $earliest;
    }
    return { error => 'Keine Session ausgewaehlt.' } unless @items;

    # --- Zielpfad ------------------------------------------------------------
    my $root  = $opt->{target};
    $root =~ s{[\\/]+$}{} if defined $root;
    return { error => 'Kein Zielordner angegeben.' } unless defined $root && length $root;

    my $event = $opt->{event};
    $event = '' unless defined $event;
    $event =~ s/^\s+|\s+$//g;
    return { error => 'Kein Eventname angegeben.' } unless length $event;

    my $folder = "$earliest - $event";
    if (my $why = validate_component($folder)) {
        return { error => "Ordnername unzulaessig ($why): $folder" };
    }
    my $target = File::Spec->catdir($root, $folder);
    $target = File::Spec->catdir($target, 'DCIM') if $opt->{dcim};

    # --- Vorbedingungen ------------------------------------------------------
    my $anc = existing_ancestor($root);
    $add->('Zielpfad erreichbar', (defined $anc ? 1 : 0),
           (defined $anc ? $anc : "kein existierender Vorfahre von $root"), 1);

    if (defined $anc) {
        my ($w, $why) = write_probe($anc);
        $add->('Schreibprobe', $w, ($w ? $anc : $why), 1);
    }

    # Enthaltensein ueber (dev,ino), nicht ueber Strings.
    my $src = $JOB{source};
    my $tgt_check = defined $anc ? $anc : $target;
    if (is_inside($tgt_check, $src)) {
        $add->('Ziel liegt nicht in der Quelle', 0,
               "Ziel liegt innerhalb von $src - das wuerde sich selbst einlesen", 1);
    } else {
        $add->('Ziel liegt nicht in der Quelle', 1, undef);
    }
    if (is_inside($src, $target)) {
        $add->('Quelle liegt nicht im Ziel', 0,
               "Quelle liegt innerhalb von $target", 1);
    } else {
        $add->('Quelle liegt nicht im Ziel', 1, undef);
    }

    # MAX_PATH: perl.exe ist NICHT longPathAware (exiftool.exe schon). Unsere
    # Namen sind "JJJJ-MM-TT HH-MM-SS-fff~hhhh.EXT" = max 33 Zeichen inkl.
    # Trenner.
    if ($IS_WIN) {
        my $budget = 259 - (length($target) + 1 + 33);
        $add->('MAX_PATH-Budget', ($budget >= 0 ? 1 : 0),
               ($budget >= 0 ? "$budget Zeichen Luft"
                             : "Zielpfad ist " . abs($budget) . " Zeichen zu tief"), 1);
    }

    # Bereits vorhandene Zaehler-Namen sind ein hartes Stopp: die wurden
    # nichtdeterministisch (readdir-Reihenfolge) vergeben und koennen beim
    # naechsten Lauf nachrutschen - genau der Pfad, auf dem ein Foto das
    # Cull-Urteil eines anderen erbt.
    my @counters;
    if (-d $target && opendir my $dh, $target) {
        while (defined(my $e = readdir $dh)) {
            push @counters, $e if $e =~ /^\d{4}-\d\d-\d\d \d\d-\d\d-\d\d-\d{3}-\d+\./;
        }
        closedir $dh;
    }
    $add->('keine Zaehler-Namen im Ziel', (@counters ? 0 : 1),
           (@counters ? scalar(@counters) . " Datei(en) mit -N-Suffix, z.B. $counters[0]"
                      : undef), 1);

    # --- Plan ----------------------------------------------------------------
    my $plan = allocate_names(\@items, $target);
    my ($bytes, $nskip, $ncopy) = (0, 0, 0);
    for my $p (@$plan) {
        my $sz = -s $p->{src};
        $p->{size} = defined $sz ? $sz : 0;
        if ($p->{action} eq 'skip-identical') { $nskip++ }
        else { $ncopy++; $bytes += $p->{size} }
    }

    # macOS legt fuer JEDE Datei, die es auf exFAT schreibt, ein AppleDouble-
    # Sidecar an (4 KB, com.apple.provenance). Das muss in die Platzrechnung.
    my $sidecars = 0;
    if (!$IS_WIN && defined $anc) {
        my @l = `df -T exfat "$anc" 2>/dev/null`;
        $sidecars = 4096 * $ncopy if @l > 1;
    }
    my $need = $bytes + $sidecars;

    my $free = defined $anc ? free_bytes($anc) : undef;
    if (defined $free) {
        my $ok = ($free > $need * 1.02) ? 1 : 0;
        $add->('freier Platz', $ok,
               sprintf('%s frei, %s benoetigt%s', human($free), human($need),
                       ($sidecars ? sprintf(' (davon %s AppleDouble-Sidecars)', human($sidecars)) : '')),
               1);
    } else {
        $add->('freier Platz', 1, 'nicht ermittelbar - wird pro Datei behandelt');
    }

    my @sfx = grep { $_->{name} =~ /~[0-9a-f]{4}\./ } @$plan;
    $add->('Kollisionen', 1,
           (@sfx ? scalar(@sfx) . ' Datei(en) bekommen ein Hash-Suffix' : 'keine'));
    $add->('schon importiert', 1,
           ($nskip ? "$nskip Datei(en) sind inhaltsgleich schon im Ziel und werden uebersprungen"
                   : 'keine'));

    $JOB{exec} = {
        target => $target, folder => $folder, root => $root,
        plan => $plan, ncopy => $ncopy, nskip => $nskip,
        bytes => $bytes, need => $need,
        blockers => \@blockers,
    };

    return {
        target   => $target,
        folder   => $folder,
        ncopy    => $ncopy,
        nskip    => $nskip,
        bytes    => $bytes,
        need     => $need,
        checks   => \@checks,
        blockers => \@blockers,
        sample   => [ map { { from => (File::Spec->splitpath($_->{src}))[2],
                              to   => $_->{name} } }
                      @$plan[0 .. ($#$plan > 4 ? 4 : $#$plan)] ],
    };
}

# --- mkdir -p ohne File::Path ------------------------------------------------
# File::Path ist im Windows-Bundle nicht verifiziert; das hier sind 10 Zeilen.
sub mkpath_ {
    my ($dir) = @_;
    return (1, undef) if -d $dir;
    my ($vol, $dirs) = File::Spec->splitpath($dir, 1);
    my @parts = File::Spec->splitdir($dirs);
    my $cur = '';
    for my $i (0 .. $#parts) {
        my $p = $parts[$i];
        $cur = File::Spec->catdir(@parts[0 .. $i]);
        my $full = length($vol) ? File::Spec->catpath($vol, $cur, '') : $cur;
        $full =~ s{[\\/]+$}{};
        next unless length $full;
        next if -d $full;
        mkdir $full or return (0, "mkdir $full: $!");
    }
    return (-d $dir) ? (1, undef) : (0, "Verzeichnis fehlt nach mkdir: $dir");
}

# --- Kopier-Zustandsmaschine -------------------------------------------------
# Gestueckelt INNERHALB einer Datei: ein 2-GB-Video wuerde die GUI sonst 45 s
# blockieren. Pro Tick werden maximal $COPY_BUDGET Bytes bewegt.
my $COPY_BUDGET = 8 * 1024 * 1024;
my $COPY_CHUNK  = 1024 * 1024;
my $MAX_FAILS   = 5;      # eine abgezogene Karte erzeugt sonst 1400 gleiche Fehler
my %CP;

sub copy_start {
    my $ex = $JOB{exec} or return (0, 'kein Preflight');
    return (0, 'Preflight hat blockiert: ' . join('; ', @{ $ex->{blockers} }))
        if @{ $ex->{blockers} || [] };

    my ($ok, $why) = mkpath_($ex->{target});
    return (0, $why) unless $ok;
    my ($w, $why2) = write_probe($ex->{target});
    return (0, $why2) unless $w;

    %CP = (i => 0, stage => 'open', results => [], fails => 0, fails_row => 0,
           done_bytes => 0, done_files => 0, verified => 0);
    $JOB{phase} = 'copy';
    $JOB{msg}   = 'kopieren ...';
    return (1, undef);
}

sub cp_finish_file {
    my ($p, $status, $detail) = @_;
    push @{ $CP{results} }, {
        src => $p->{src}, name => $p->{name}, status => $status, detail => $detail,
    };
    if ($status eq 'ok') { $CP{verified}++; $CP{fails_row} = 0 }
    elsif ($status eq 'skip') { $CP{fails_row} = 0 }
    else { $CP{fails}++; $CP{fails_row}++ }
    $CP{done_files}++;
    $CP{i}++;
    $CP{stage} = 'open';
    delete @CP{qw(sfh dfh md5s md5d off size dst)};
}

sub copy_tick {
    my $ex   = $JOB{exec} or return;
    my $plan = $ex->{plan};
    my $spent = 0;

    while ($spent < $COPY_BUDGET) {
        if ($CP{fails_row} >= $MAX_FAILS) {
            $JOB{phase} = 'copied';
            $JOB{msg} = "abgebrochen nach $MAX_FAILS Fehlern in Folge - "
                      . 'Karte abgezogen oder Ziel voll?';
            return;
        }
        if ($CP{i} > $#$plan) {
            $JOB{phase} = 'copied';
            $JOB{msg} = sprintf('%d kopiert und verifiziert, %d uebersprungen, %d Fehler',
                                $CP{verified}, scalar(grep { $_->{status} eq 'skip' } @{ $CP{results} }),
                                $CP{fails});
            return;
        }
        my $p = $plan->[$CP{i}];

        # --- open ---
        if ($CP{stage} eq 'open') {
            if ($p->{action} eq 'skip-identical') {
                cp_finish_file($p, 'skip', 'inhaltsgleich schon im Ziel');
                next;
            }
            my $dst = File::Spec->catfile($ex->{target}, $p->{name});
            my ($sfh, $dfh);
            unless (open($sfh, '<', $p->{src})) {
                cp_finish_file($p, 'fail', "Quelle nicht lesbar: $!"); next;
            }
            binmode $sfh, ':raw';
            # O_EXCL: ein belegter Name MUSS laut scheitern, nicht still
            # ueberschreiben. Das ist die Lehre aus dem Zwei-Karten-Test.
            unless (sysopen($dfh, $dst, O_WRONLY | O_CREAT | O_EXCL)) {
                close $sfh;
                cp_finish_file($p, 'fail', "Ziel existiert bereits oder nicht anlegbar: $!");
                next;
            }
            binmode $dfh, ':raw';
            @CP{qw(sfh dfh dst off size)} = ($sfh, $dfh, $dst, 0, $p->{size});
            $CP{md5s} = Digest::MD5->new;
            $CP{stage} = 'stream';
        }

        # --- stream: lesen, hashen, schreiben ---
        # Der Quell-Hash entsteht WAEHRHEND des Kopierens. Wir lesen die Bytes
        # ohnehin; Hashen kostet gemessen 8 % (409 MiB/s CPU gegen 130 MiB/s
        # Karte). Dadurch wird die Voll-Verifikation +47 % statt +147 %.
        if ($CP{stage} eq 'stream') {
            while ($spent < $COPY_BUDGET) {
                my $buf = '';
                my $n = sysread($CP{sfh}, $buf, $COPY_CHUNK);
                if (!defined $n) {
                    close $CP{sfh}; close $CP{dfh}; unlink $CP{dst};
                    cp_finish_file($p, 'fail', "Lesefehler: $!");
                    last;
                }
                if ($n == 0) {
                    close $CP{sfh};
                    unless (close $CP{dfh}) {
                        unlink $CP{dst};
                        cp_finish_file($p, 'fail', "Schreibfehler beim Schliessen: $!");
                        last;
                    }
                    $CP{stage} = 'verify';
                    $CP{off} = 0;
                    $CP{md5d} = Digest::MD5->new;
                    last;
                }
                my $w = syswrite($CP{dfh}, $buf, $n);
                if (!defined $w || $w != $n) {
                    my $e = "$!";
                    close $CP{sfh}; close $CP{dfh}; unlink $CP{dst};
                    cp_finish_file($p, 'fail', "Schreibfehler: $e");
                    last;
                }
                $CP{md5s}->add($buf);
                $CP{off} += $n;
                $CP{done_bytes} += $n;
                $spent += $n;
            }
            next;
        }

        # --- verify: Ziel einmal lesen und vergleichen ---
        # Stichproben waeren hier eine Scheinersparnis: 512 KB Kopf+Fuss decken
        # bei einem 9-MB-JPEG 12 % ab und sind fuer die Mitte blind - genau da,
        # wo ein Sektorfehler landet. Ein mittendrin beschaedigtes JPEG oeffnet
        # sich noch, mit gruen verschmierter unterer Haelfte.
        if ($CP{stage} eq 'verify') {
            unless ($CP{vfh}) {
                unless (open($CP{vfh}, '<', $CP{dst})) {
                    cp_finish_file($p, 'fail', "Ziel nicht lesbar zur Pruefung: $!");
                    next;
                }
                binmode $CP{vfh}, ':raw';
            }
            while ($spent < $COPY_BUDGET) {
                my $buf = '';
                my $n = sysread($CP{vfh}, $buf, $COPY_CHUNK);
                if (!defined $n) {
                    close $CP{vfh}; delete $CP{vfh};
                    cp_finish_file($p, 'fail', "Lesefehler bei der Pruefung: $!");
                    last;
                }
                if ($n == 0) {
                    close $CP{vfh}; delete $CP{vfh};
                    my $ds = $CP{md5s}->hexdigest;
                    my $dd = $CP{md5d}->hexdigest;
                    if ($ds ne $dd) {
                        unlink $CP{dst};
                        cp_finish_file($p, 'fail',
                            'MD5 weicht ab - Kopie verworfen');
                        last;
                    }
                    # mtime wiederherstellen: File::Copy tut es nicht, und
                    # FileModifyDate ist die letzte Rueckfallebene der
                    # Namensfindung - eine Kopie ohne mtime-Fix wuerde kuenftige
                    # Laeufe anders benennen. exFAT speichert nur ganze Sekunden.
                    my @st = stat($p->{src});
                    utime $st[9], $st[9], $CP{dst} if @st;
                    cp_finish_file($p, 'ok', $ds);
                    last;
                }
                $CP{md5d}->add($buf);
                $spent += $n;
            }
            next;
        }
    }
}

# --- Loeschen der Originale --------------------------------------------------
# Getrennter, ausdruecklicher Schritt. Geloescht wird NUR, was byteweise
# verifiziert im Ziel liegt. Das Original ist bis zu diesem Klick das Undo -
# deshalb braucht dieses Programm kein Manifest.
my %DEL;

sub delete_start {
    my $ex = $JOB{exec} or return (0, 'kein Plan');
    return (0, 'noch nichts kopiert') unless %CP && @{ $CP{results} || [] };

    # Nie loeschen, wenn die Quelle im Ziel liegt - dann wuerde man die Kopie
    # selbst wegwerfen.
    return (0, 'Quelle liegt im Zielbaum - Loeschen verweigert')
        if is_inside($JOB{source}, $ex->{target});

    my @cand = grep { $_->{status} eq 'ok' } @{ $CP{results} };
    return (0, 'keine verifizierten Kopien vorhanden') unless @cand;

    %DEL = (i => 0, list => \@cand, deleted => 0, kept => 0, errors => []);
    $JOB{phase} = 'delete';
    $JOB{msg}   = 'Originale loeschen ...';
    return (1, undef);
}

sub delete_tick {
    my $ex = $JOB{exec};
    my $n  = 0;
    while ($n < 200) {                     # Loeschen ist billig, groessere Haeppchen
        if ($DEL{i} > $#{ $DEL{list} }) {
            $JOB{phase} = 'done';
            $JOB{msg} = sprintf('%d Original(e) geloescht, %d behalten, %d Fehler',
                                $DEL{deleted}, $DEL{kept}, scalar @{ $DEL{errors} });
            return;
        }
        my $r = $DEL{list}[ $DEL{i}++ ];
        $n++;
        my $dst = File::Spec->catfile($ex->{target}, $r->{name});

        # Letzte Sicherung unmittelbar vor dem unlink: die Kopie muss da sein
        # und dieselbe Groesse haben. Wenn zwischen Kopieren und Loeschen etwas
        # passiert ist - Karte gewechselt, Ziel aufgeraeumt - wird nicht
        # geloescht.
        my $ssz = -s $r->{src};
        my $dsz = -s $dst;
        if (!defined $dsz) {
            $DEL{kept}++;
            push @{ $DEL{errors} }, "$r->{name}: Kopie nicht mehr vorhanden";
            next;
        }
        if (!defined $ssz || $ssz != $dsz) {
            $DEL{kept}++;
            push @{ $DEL{errors} }, "$r->{name}: Groesse weicht ab - nicht geloescht";
            next;
        }
        if (unlink $r->{src}) {
            $DEL{deleted}++;
            # macOS-AppleDouble-Sidecar des Originals mitnehmen, falls vorhanden.
            my ($v, $d, $b) = File::Spec->splitpath($r->{src});
            my $side = File::Spec->catpath($v, $d, "._$b");
            unlink $side if -e $side;
        } else {
            $DEL{kept}++;
            push @{ $DEL{errors} }, "$r->{name}: $!";
        }
    }
}

# --- Scheduler-Anbindung -----------------------------------------------------
sub exec_state {
    my $ex = $JOB{exec};
    return undef unless $ex;
    my $total_b = $ex->{bytes} || 0;
    my @fails = grep { $_->{status} eq 'fail' } @{ $CP{results} || [] };
    return {
        target     => $ex->{target},
        folder     => $ex->{folder},
        ncopy      => $ex->{ncopy},
        nskip      => $ex->{nskip},
        bytes      => $total_b,
        done_files => ($CP{done_files} || 0),
        done_bytes => ($CP{done_bytes} || 0),
        verified   => ($CP{verified}   || 0),
        percent    => ($total_b ? int(100 * ($CP{done_bytes} || 0) / $total_b) : 0),
        fails      => [ map { { name => $_->{name}, detail => $_->{detail} } }
                        @fails[0 .. ($#fails > 9 ? 9 : $#fails)] ],
        nfails     => scalar @fails,
        deleted    => ($DEL{deleted} || 0),
        kept       => ($DEL{kept}    || 0),
        del_errors => [ @{ $DEL{errors} || [] }[0 .. ((scalar @{ $DEL{errors} || [] }) > 9 ? 9 : $#{ $DEL{errors} || [] }) ] ],
        can_delete => ((($CP{verified} || 0) > 0 && ($JOB{phase} || '') eq 'copied') ? \1 : \0),
    };
}
# ============================================================================
# DISPATCH - muss am Dateiende stehen, damit alle file-scope-my-Variablen
# (Server-Zustand) initialisiert sind, bevor run_server sie benutzt.
# ============================================================================

if (!defined $MODE) {
    exit(run_server());
}

die "Verzeichnis fehlt oder existiert nicht: " . (defined $DIR ? $DIR : '(keins)') . "\n"
    unless defined $DIR && -d $DIR;
$DIR = abs_path($DIR);

my $rc = $MODE eq 'compare'  ? mode_compare($DIR)
       : $MODE eq 'sessions' ? mode_sessions($DIR)
       : $MODE eq 'plan'     ? mode_plan($DIR)
       : die "unbekannter Modus\n";
exit($rc ? 1 : 0);
