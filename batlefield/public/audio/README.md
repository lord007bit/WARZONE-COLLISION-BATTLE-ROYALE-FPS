# Optional recorded audio

The game synthesises every sound at runtime, so this folder can stay empty — and
when it does, nothing is downloaded and no request 404s.

To replace a synthesised cue with a recording:

1. drop the file here (`.wav`, `.ogg`, `.mp3` or `.m4a`);
2. list it in `manifest.json` under `cues`:

```json
{
  "version": 1,
  "cues": {
    "shot.ar": "ar-report.wav",
    "reload.0": "mag-out.ogg",
    "footstep.hard": "boot-concrete.wav"
  }
}
```

Cue ids: `shot.pistol`, `shot.smg`, `shot.ar`, `shot.lmg`, `shot.shotgun`,
`shot.dmr`, `shot.sniper`, `reload.0` (mag out), `reload.1` (mag in),
`reload.2` (bolt), `footstep.grass`, `footstep.hard`, `footstep.sand`,
`footstep.water`.

Paths must be plain relative file names inside this folder. A cue that is
missing, unsafe or undecodable is skipped silently and the synthesiser keeps
playing — the game never depends on a file being present.
