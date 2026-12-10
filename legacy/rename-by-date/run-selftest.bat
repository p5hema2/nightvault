@echo off
setlocal
title rename-by-date selftest

rem Die .pl wird NIE ausgefuehrt - sie ist ein Argument fuer perl.exe.
rem Windows braucht also keine .pl-Verknuepfung und kein installiertes Perl.
rem
rem %~dp0 endet IMMER mit Backslash und ist immer absolut, auch bei Doppelklick.
rem Niemals "%~dp0" als eigenes Argument an eine .exe uebergeben: das \" gilt
rem als escaptes Anfuehrungszeichen und frisst das naechste Argument.
set "HERE=%~dp0"
set "PERL=%HERE%win\exiftool_files\perl.exe"
set "PLIB=%HERE%win\exiftool_files\lib"
set "SCRIPT=%HERE%lib\rbd-selftest.pl"

rem Fremde Perl-Installation neutralisieren: ein PERL5LIB von ActiveState wird
rem @INC VORANGESTELLT und laedt XS-Module eines anderen Builds -> Crash.
set "PERL5LIB="
set "PERLLIB="
set "PERL5OPT="
set "PERL_UNICODE="

if not exist "%PERL%" goto nointerp
if not exist "%SCRIPT%" goto noscript

rem Kein EnableDelayedExpansion: ein "!" in einem Event-Namen wuerde gefressen.
"%PERL%" -I"%PLIB%" "%SCRIPT%" --timing --picker --browser %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" (
  echo.
  echo rename-by-date selftest endete mit Code %RC%.
)
pause
endlocal & exit /b %RC%

:nointerp
echo FEHLER: nicht gefunden: %PERL%
echo Den kompletten Ordner rename-by-date kopieren, nicht nur diese Datei.
pause
exit /b 9

:noscript
echo FEHLER: nicht gefunden: %SCRIPT%
pause
exit /b 9
