A tiny synthetic "suite" shaped like the worldbox-suite repo (mods/ and expansions/, each mod with
mod.json and Code/*.cs), for the tests that run everywhere. The settings classes follow the real
mods' pattern (SuiteData.ReadPath(dir, "<name>_config.json") inside the config class, comments with
ranges and choices) but only hold a few made-up fields. Tests against the real mods need
WORLDBOX_SUITE_DIR (a worldbox-suite checkout, read only).
