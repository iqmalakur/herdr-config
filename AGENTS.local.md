# Git rules for this Herdr setup

Use [SETUP.md](SETUP.md) for device setup and [features/README.md](features/README.md)
for feature guides. Keep local setup results and project data under `data/`.

This repository stores portable configuration. Git ignores all paths by
default. The root exceptions are `.gitignore`, `AGENTS.local.md`,
`README.md`, `SETUP.md`, `settings.json`, and `keys.json`. Track feature guides individually under
`features/` using exact path exceptions in `.gitignore`.

Keep Herdr's generated files, shipped assets, and runtime state ignored.
Herdr rewrites `AGENTS.md` on startup. Keep lasting setup notes here.

## Custom layouts, mods, and themes

The `!/layouts/`, `!/mods/`, and `!/themes/` rules let Git inspect those
directories. The following rules ignore their contents by default.

When you create a custom item, add an exception for its exact path after
the matching ignore rule in `.gitignore`. Replace the example names below
with the actual names.

```gitignore
!/layouts/
/layouts/*
!/layouts/my-layout.json

!/mods/
/mods/*
!/mods/my-mod/

!/themes/
/themes/*
!/themes/my-theme.json
```

A mod directory exception includes its contents. Check the file list with
`git status --short --untracked-files=all` before staging. Keep local state
and generated files out of the repository.
