#!/bin/zsh
set -eu
VOICE_ROOT="${0:A:h}"
cd "$VOICE_ROOT"
while true; do
  print '\nAllMind Local Voice'
  print '1  Show installation status'
  print '2  Generate and play a sample voice'
  print '3  Open saved audio and transcripts'
  print '4  Run the offline installation check'
  print '0  Exit'
  read -r 'choice?Choose a number: '
  case "$choice" in
    1) ./voice status || true ;;
    2) ./voice speak 'Hello. Let us explore your question step by step.' --play || true ;;
    3) /usr/bin/open "$VOICE_ROOT/outputs" ;;
    4) ./voice self-test || true ;;
    0) exit 0 ;;
    *) print 'Choose 0, 1, 2, 3, or 4.' ;;
  esac
done
