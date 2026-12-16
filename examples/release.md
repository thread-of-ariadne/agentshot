# Make a Daybook release kit

Run these commands from the repository root. They use the demo app, a generated
music loop and a soft tap sound.

```bash
node examples/make-audio.mjs
node bin/agentshot.mjs capture examples/scenarios/phone-still.json
node bin/agentshot.mjs capture examples/scenarios/desktop-focus.json
node bin/agentshot.mjs check examples/recipes/family-focus.json
node bin/agentshot.mjs pack examples/recipes/help-step1.json examples/recipes/family-focus.json --out work/daybook-release --note "Daybook release" --by Codex
```

Open `work/daybook-release/index.html` in a browser to preview the screenshot,
play the demo and check its contact sheet. Move the entire folder together.
All file links in `manifest.json` are relative to that folder. Each entry gives the
exported pixel dimensions and byte count. The MP4 entry also reports its actual
duration, frame rate and audio format.

The command creates new versions in the selected library like `render`.
Use a different output folder for a second run. Existing directories are never reused.
