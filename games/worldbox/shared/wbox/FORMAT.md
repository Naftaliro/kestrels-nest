# WorldBox save format (saveVersion 17)

Notes for the `.wbox` library in this folder. Sources: the 12 real save slots on the dev machine
(Steam build 19962337, Unity 2022.3.60f1, saves written with and without NeoModLoader), and the
field names, `[DefaultValue]` attributes and enums of the game's save classes (`SavedMap`,
`MapMetaData`, `MapStats`, `ActorData`, `CityData`, ...), read through .NET reflection. No game code
is copied here.

Anything marked **(in-game check)** has only been confirmed on files, not by loading an edited
save in the game.

## A save slot

`%USERPROFILE%\AppData\LocalLow\mkarpenko\WorldBox\saves\save<N>\` (macOS:
`~/Library/Application Support/mkarpenko/WorldBox/saves`, Linux: `~/.config/unity3d/mkarpenko/WorldBox/saves`).
Autosaves live next to it in `autosaves\`. The folder also holds `steam_autocloud.vdf` (Steam Cloud).

| file | what it is |
|---|---|
| `map.wbox` | the world: zlib-compressed UTF-8 JSON (`78 DA` header). The game also knows `map.wbax` (uncompressed). |
| `map.meta` | plain JSON summary for the load screen (no BOM) |
| `preview.png` | RGBA, **one pixel per tile** (256x256 for a 4x4 map, 1536x1536 for 24x24), y = 0 at the bottom |
| `preview_small.png` | RGBA 32x32 icon. Not a plain downscale or crop of `preview.png`; drawn by the game. |
| `map_stats.s3db` | SQLite 3 history database (see below). Optional. |

The game rewrites all of these each time it saves the world. It refuses `saveVersion` 15 and older.

## Defaults and omitted fields

The game serializes with default values left out. Every field has a declared default, and **most
id references default to -1, not 0**. A missing field means its default:

- `-1` (none): every `*_id`, `*ID` and id-reference field: `cityID`, `civ_kingdom_id`, `homeBuildingID`,
  `transportID`, `culture`, `clan`, `subspecies`, `language`, `plot`, `religion`, `family`, `army`, `lover`,
  `best_friend_id`, `parent_id_1/2`, `ancestor_family` (actors); `kingdomID`, `leaderID`, `founder_id`,
  `last_leader_id`, `last_kingdom_id`, `id_culture/language/religion` (cities); `kingID`, `capitalID`,
  `last_capital_id`, `royal_clan_id`, `allianceID` (kingdoms); `main_attacker`, `main_defender`,
  `started_by_*_id` (wars); `id_city`, `id_captain`, `id_kingdom` (armies); `chief_id` (clans);
  `alpha_id`, `main_founder_id_1/2`, `original_family_1/2` (families); all plot `id_*` fields; `creator_*_id`,
  `author_*_id`; `original_color_id`, `name_culture_id`, `frameID`, `head`; base `id`.
- `1`: `generation`, `level`, `age_overgrowth`, `age`, all `mapStats.id_*` counters, `life_dna`,
  `world_ages_speed_multiplier`, kingdom `last_army_id`.
- `100`: `health` (that's why `"health": 0` is written out for dead-ish units).
- `true`: `PlayerOptionData.boolVal` (world laws). **A law without `boolVal` is ON**; off is `"boolVal": false`.
- `1` (`Normal`): building `state`. Ruins are written as `"state": 4`.
- `"normal"`: war `war_type` (only `"rebellion"` is ever written).
- `0` / `""` / `false` / empty: everything else.

So to clear a reference, delete the key (the editing API does that); don't write 0.

No real save contained a negative id or any integer longer than 15 digits, so JSON numbers are
safe in JavaScript.

## Top level (`SavedMap`)

`saveVersion`, `width`, `height` (in chunks), `hotkey_tabs_data`, `camera_pos_x/y`, `camera_zoom`
(floats, tile units), `mapStats`, `worldLaws`, `tileMap`, `tileArray`, `tileAmounts`, `fire`,
`conwayEater`, `conwayCreator`, `frozen_tiles`, `tiles` (always empty), then the entity lists
`cities`, `actors_data`, `buildings`, `kingdoms`, `clans`, `alliances`, `wars`, `plots`, `relations`,
`cultures`, `books`, `subspecies`, `languages`, `religions`, `families`, `armies`, `items`.
Legacy fields the class still has: `tileString`, `actors` (old saves).

### Tiles

- 1 chunk = 64x64 tiles. Real maps: 4x4 (256 tiles), 5x5, 10x4, up to 24x24 (1536x1536).
- `tileMap`: palette of tile names. Plain names (`deep_ocean`, `close_ocean`, `shallow_waters`,
  `pit_*`, `sand`, `soil_low`, `soil_high`, `hills`, `mountains`, `summit`, `lava0..3`) or
  `base:top` pairs (`soil_low:grass_low`, `soil_high:jungle_high`, `sand:road`,
  `soil_high:wall_order`, `hills:wall_order`, `sand:field`, ...). Biomes come in `_low`/`_high`
  to match the soil; roads, fields and walls (`wall_order`, `wall_iron`, `wall_ancient`,
  `wall_green`, `wall_wild` per WorldRelics) are tops too.
- `tileArray[y]` / `tileAmounts[y]`: run-length encoded rows, y = 0 is the **bottom** row.
  The game's palette is in first-seen order (row 0 first), which is what `encodeTiles` produces:
  every real save re-encodes byte-for-byte identically.
- `fire`, `frozen_tiles`, `conwayEater`, `conwayCreator`: flat indices `y * width_tiles + x`.
  Fire is never on water; frost is never on lava.

### mapStats (`MapStats`)

Name/description/`player_name`/`player_mood`, `custom_data`, `world_time` (seconds of game time),
`history_current_year`, world age state (`world_age_id`, `world_age_slot_index`,
`world_age_started_at`, `same_world_age_started_at`, `current_world_ages_duration`,
`current_age_progress`, `is_world_ages_paused`, `world_ages_speed_multiplier`, `world_ages_slots`
= the 8-slot age cycle), lifetime totals (`housesBuilt`, `population`, `creaturesBorn`,
`deaths`, `deaths_*`, `kingdomsCreated/Destroyed`, `warsStarted`, `peacesMade`, ...), and the
monotonic id counters: `id_unit`, `id_building`, `id_kingdom`, `id_city`, `id_culture`, `id_clan`,
`id_alliance`, `id_war`, `id_plot`, `id_book`, `id_subspecies`, `id_family`, `id_army`,
`id_language`, `id_religion`, `id_item`, `id_diplomacy` (relations), `id_projectile`, `id_status`,
plus `life_dna`. A counter must stay above every id in its list.

### worldLaws

`{"list": [{"name": "world_law_hunger"}, {"name": "world_law_rat_plague", "boolVal": false}, ...]}`.
49 `world_law_*` entries followed by 11 `age_*` entries (which ages the age cycle may pick).
`PlayerOptionData` also has `stringVal` and `intVal` (unused by laws in the saves seen).

### Entities

All records have `id`, usually `name`, `created_time` (world_time when created), optional
`died_time`, `favorite`, `past_names`, `custom_data_*`. "Meta" objects (kingdoms, cities, clans,
alliances, cultures, languages, religions, subspecies, families, armies, wars, plots) add
`color_id`, `original_color_id`, `renown`, `total_kills/deaths/births`, `deaths_*`, `saved_traits`.

| list | key fields (references in bold) |
|---|---|
| `actors_data` | `asset_id` (species), `x`,`y` (tile), `profession` (UnitProfession: 0 Nothing, 1 Baby, 2 Unit, 3 King, 4 Leader, 5 Warrior), `sex` (0 M, 1 F, 2 None), `health`, `level`, `experience`, `money`, `loot`, `happiness` (can be negative), `stamina`, `mana`, `nutrition`, `kills`, `births`, `generation`, `phenotype_index/shade`, `favorite_food`, `saved_traits`, `inventory`, `custom_data_float` (diplomacy/intelligence/stewardship/warfare); **`cityID`, `civ_kingdom_id`, `homeBuildingID`, `transportID`, `army`, `clan`, `culture`, `name_culture_id`, `language`, `religion`, `subspecies`, `family`, `ancestor_family`, `parent_id_1/2`, `lover`, `best_friend_id`, `plot`, `saved_items[]`** |
| `buildings` | `asset_id`, `mainX`,`mainY` (tile), `frameID`, `health`, `state` (BuildingState: 0 None, 1 Normal, 2 CivKingdom, 3 CivAbandoned, 4 Ruins, 5 Removed), `grow_time` (crops), `resources.saved_resources`, `custom_data_flags`; **`cityID`, `books.list_books[]`**. Trees, plants, minerals and crops are buildings too (200k of them on a 24x24 map). A house without `cityID` is abandoned. |
| `cities` | `zones[]` ({x, y} in 8x8-tile zones; 0 omitted), `equipment` (item_storage_weapons/helmets/armor/boots/rings/amulets: **item ids**), `original_actor_asset`, `founder_name`, `past_rulers[]` ({id, name, ...}), `total_leaders`, `timer_supply`, `timestamp_kingdom`, food/migration stats; **`kingdomID`, `last_kingdom_id`, `leaderID`, `last_leader_id`, `founder_id`, `id_culture`, `id_language`, `id_religion`** |
| `kingdoms` | `motto`, `original_actor_asset`, `banner_background_id`, `banner_icon_id`, `past_rulers[]`, `total_kings`, `timer_new_king`, `timestamp_king_rule/last_war/alliance/new_conquest` (default -1); **`kingID`, `capitalID`, `last_capital_id`, `royal_clan_id`, `allianceID`, `id_culture`, `id_language`, `id_religion`** |
| `clans` | `motto`, `past_chiefs[]`, `founder_*_name`, `creator_species_id`, `creator_subspecies_name`; **`chief_id`, `founder_actor_id`, `founder_kingdom_id`, `founder_city_id`, `creator_subspecies_id`** |
| `alliances` | `motto`, `alliance_type`, `timestamp_member_joined`, `founder_*_name`; **`kingdoms[]`, `founder_kingdom_id`, `founder_actor_id`** |
| `wars` | `war_type`, `winner` (WarWinner: 0 Nobody, 1 Attackers, 2 Defenders, 3 Peace, 4 Merged), `died_time`, `dead_attackers`, `dead_defenders`, `total_deaths`, `started_by_*_name`; **`main_attacker`, `main_defender`, `list_attackers[]`, `list_defenders[]` (still fighting), `past_*[]`, `died_attackers[]`, `died_defenders[]` (kingdoms that fell during the war), `started_by_kingdom_id`, `started_by_actor_id`**. A war is active while `died_time` and `winner` are unset. |
| `plots` | `plot_type_id`, `founder_name`, `forced`, `progress_current`; **`founder_id`, `id_initiator_actor/city/kingdom`, `id_target_actor/city/kingdom/alliance/war`** (actors point back via `plot`) |
| `relations` | `rel_id` = `"<kingdom1_id>_<kingdom2_id>"`, `timestamp_last_war_ended`; **`kingdom1_id`, `kingdom2_id`** (one record per pair, either order) |
| `cultures` | `onomastics`, `name_template_set`, `banner_decor_id/element_id`, `creator_*_name`; **`creator_id`, `creator_city_id`, `creator_clan_id`, `creator_kingdom_id`, `creator_subspecies_id`, `parent_culture_id`** |
| `books` | `book_type`, `path_cover`, `path_icon`, `times_read`, `trait_id_*`, `*_name` copies; **`author_id`, `author_clan_id`, `author_kingdom_id`, `author_city_id`, `language_id`, `culture_id`, `religion_id`, `building_id`** |
| `subspecies` | `species_id`, `biome_variant`, `saved_chromosome_data`, `saved_actor_birth_traits`, `skin_id`, `mutation`, `generation`; **`skeleton_form_id`, `parent_subspecies`, `evolved_into_subspecies`** |
| `languages`, `religions` | `speakers_*` (languages), banners, `creator_*_name`; **`creator_*_id`** |
| `families` | banners, `founder_actor_name_1/2`, `species_id`, `subspecies_name`; **`alpha_id`, `main_founder_id_1/2`, `founder_city_id`, `founder_kingdom_id`, `subspecies_id`, `original_family_1/2`** |
| `armies` | `past_captains[]`; **`id_city`, `id_captain`, `id_kingdom`** |
| `items` | `asset_id`, `material`, `durability`, `modifiers[]`, `by`, `from`, `kills`, `created_by_player`; **`creator_id`, `creator_kingdom_id`** |

References to dead entities are normal and kept: `last_*`, `founder_*`, `creator_*`, `author_*`,
`past_*`, `died_*` all point at things that may be long gone (the history database keeps them).
Only the "live" references (current city, kingdom, king, leader, army, captain, chief, alliance
membership, active war sides, plot links, lovers/friends, transport) must point at existing records.

## map.meta (`MapMetaData`)

Field order as the game writes it: `saveVersion`, `width`, `height`, `mapStats` (an exact copy of
the save's mapStats), then counts, then `modded`, `modsActive`, `timestamp`.
Counts with value 0 are omitted. Rules, checked against all 10 game-written metas:

| field | rule |
|---|---|
| `cities`, `kingdoms`, `books`, `wars`, `alliances`, `families`, `clans`, `cultures`, `religions`, `languages`, `subspecies` | length of that list |
| `units` | `actors_data.length` |
| `population` | sapient units: units in a kingdom plus same-species units without one. Exact game rule unknown (off by up to ~6% on one save); display only. |
| `mobs` | `units - population` |
| `structures` | `buildings.length` |
| `buildings` | buildings with a `cityID` |
| `vegetation` | buildings whose asset matches `_tree`, `tree_`, `_plant`, `flower`, `fruit_bush`, `wheat`, `poop`, `green_herb`, `mushroom_*` (exact on every save) |
| `deaths` | `mapStats.deaths` |
| `equipment` | `items.length` |
| `favorites`, `favorite_items`, `cursed` | never non-zero in the saves seen |
| `modded` | `true` when mods were loaded (omitted otherwise) |
| `modsActive` | `["NeoModLoader"]` with NML; `[]` vanilla |
| `timestamp` | Unix seconds as a float (`1795500566.3851674`) |

The load screen reads only map.meta, so a wrong count shows the wrong number until the next save.

## map_stats.s3db

SQLite 3 (`SQLite format 3`, written by SQLite 3.44.2). The world's **history**, not needed to play:

- `WorldLogMessage` (the world log: `asset_id`, `timestamp` = year, `special1..3`, colors, `unit_id`,
  `kingdom_id`, `x`, `y`)
- `KingdomData` (archive of dead kingdoms: id, name, created/died time, colors, stats)
- yearly graph tables per entity type and resolution: `World`, `Kingdom`, `City`, `Clan`,
  `Alliance`, `Culture`, `Family`, `Army`, `Language`, `Religion`, `Subspecies`, `War` x
  `Yearly1/5/10/50/100/500/1000/5000/10000` (`id`, `timestamp` = year, then ~120 stat columns)

Rows are keyed by entity ids, so after anything that renumbers ids (stitching) the old database
describes the wrong entities. The game checks whether the file exists before loading it
(`SaveManager.doesStatsDBExist`), and two slots in the test set have no s3db at all, so a missing
database is a supported case: the world simply starts with empty graphs/log.

Policy in `writeSlot`: `statsDb: 'remove'` (default) when a slot gets a different world, `'keep'`
when writing back an edited copy of the same world (tile paint, renames, laws: ids unchanged).
Removing a kingdom or units leaves rows for ids that no longer exist, which is the same state the
game itself produces when things die. The slot snapshot keeps the old database either way.
**(in-game check)**: a slot written without s3db loads and graphs restart; a kept s3db after
entity removals shows sane history.

## Previews

`preview.png` is the game's world texture: RGBA, one pixel per tile, image top = highest y.
`renderGamePreview` uses colors measured from the game's previews (most common pixel per tile
type; 72-96% of pixels match the game's own previews on the 10 real slots; the rest are buildings,
units and frost the game draws on top). `preview_small.png` is a 32x32 RGBA icon that isn't a
plain downscale of the big preview; we write a box-filtered 32x32 of ours. The game redraws both
on its next save. Non-square maps: the game's small preview size for e.g. 10x4 wasn't observed
(both 10x4 slots were exported by the old Python Studio); we always write 32x32.
**(in-game check)**: previews written by us show on the load screen.

## Things only an in-game load can confirm

1. Edited saves load: tile paint (incl. painting water under buildings/units), removed kingdoms
   (released units become kingdomless; kept buildings become abandoned), deleted units, started
   and ended wars (`winner: 3` Peace), law toggles, `setWorldAge`.
2. Released units: kings/leaders/warriors are set back to `profession: 2` (Unit); whether the
   game re-homes them or they wander is the game's call.
3. A kingdom whose king was deleted (`kingID` removed) elects a new one; a city with no
   `leaderID` gets one; a clan without `chief_id` keeps working.
4. Renaming a kingdom without setting a "custom name" flag: the game may rename it later
   (no such flag exists in saveVersion 17 records; the s3db has `custom_name`).
5. Stitched saves from the new code load like the Python Studio's did (same output, so expected).
6. A slot with a game-style preview but no s3db shows correctly in the load menu.
