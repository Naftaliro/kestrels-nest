// TypeScript shapes for WorldBox saveVersion 17 saves (map.wbox) and map.meta.
//
// Field lists come from the real saves plus the game's own save classes (field names and their
// [DefaultValue] attributes). The game omits a field when it holds its default, so every field is
// optional here. FORMAT.md lists the defaults: most *_id / *ID references default to -1 ("none"),
// so an omitted reference means "none", not 0. Unknown extra fields are kept as-is (index
// signatures) so nothing a mod or a newer game version writes is ever dropped on save.

export type Id = number

interface Extra {
  [key: string]: unknown
}

/** BaseSystemData: shared by every entity record */
export interface BaseRecord extends Extra {
  id?: Id
  name?: string
  name_culture_id?: Id
  created_time?: number
  died_time?: number
  favorite?: boolean
  past_names?: { name?: string; timestamp?: number; [k: string]: unknown }[]
  custom_data_int?: Record<string, number>
  custom_data_long?: Record<string, number>
  custom_data_float?: Record<string, number>
  custom_data_bool?: Record<string, boolean>
  custom_data_string?: Record<string, string>
  custom_data_flags?: string[]
}

/** MetaObjectData: kingdoms, cities, cultures, clans, ... */
export interface MetaRecord extends BaseRecord {
  color_id?: number
  original_color_id?: number
  renown?: number
  total_kills?: number
  total_deaths?: number
  total_births?: number
  saved_traits?: string[]
}

export interface PastRecord extends Extra {
  id?: Id
  name?: string
}

export interface ZoneData {
  x?: number
  y?: number
}

/** UnitProfession enum */
export const UnitProfession = { Nothing: 0, Baby: 1, Unit: 2, King: 3, Leader: 4, Warrior: 5 } as const
/** WarWinner enum */
export const WarWinner = { Nobody: 0, Attackers: 1, Defenders: 2, Peace: 3, Merged: 4 } as const
/** BuildingState enum (BuildingData.state, default Normal) */
export const BuildingState = { None: 0, Normal: 1, CivKingdom: 2, CivAbandoned: 3, Ruins: 4, Removed: 5 } as const
/** ActorSex enum */
export const ActorSex = { Male: 0, Female: 1, None: 2 } as const

export interface ActorData extends BaseRecord {
  asset_id?: string
  x?: number
  y?: number
  health?: number
  profession?: number
  saved_traits?: string[]
  saved_items?: Id[]
  inventory?: Record<string, unknown>
  transportID?: Id
  homeBuildingID?: Id
  cityID?: Id
  civ_kingdom_id?: Id
  favorite_food?: string
  sex?: number
  head?: number
  culture?: Id
  clan?: Id
  subspecies?: Id
  language?: Id
  plot?: Id
  religion?: Id
  family?: Id
  army?: Id
  lover?: Id
  best_friend_id?: Id
  parent_id_1?: Id
  parent_id_2?: Id
  ancestor_family?: Id
  generation?: number
  renown?: number
  kills?: number
  births?: number
  level?: number
  experience?: number
  money?: number
  loot?: number
  happiness?: number
  stamina?: number
  mana?: number
  nutrition?: number
  phenotype_index?: number
  phenotype_shade?: number
}

export interface BuildingData extends BaseRecord {
  asset_id?: string
  mainX?: number
  mainY?: number
  cityID?: Id
  state?: number
  frameID?: number
  health?: number
  grow_time?: number
  resources?: { saved_resources?: unknown[]; [k: string]: unknown }
  books?: { list_books?: Id[]; [k: string]: unknown }
}

export interface CityData extends MetaRecord {
  kingdomID?: Id
  last_kingdom_id?: Id
  leaderID?: Id
  last_leader_id?: Id
  founder_id?: Id
  founder_name?: string
  id_culture?: Id
  id_language?: Id
  id_religion?: Id
  original_actor_asset?: string
  zones?: ZoneData[]
  equipment?: Record<string, Id[]>
  past_rulers?: PastRecord[]
  total_leaders?: number
}

export interface KingdomData extends MetaRecord {
  motto?: string
  kingID?: Id
  capitalID?: Id
  last_capital_id?: Id
  royal_clan_id?: Id
  allianceID?: Id
  id_culture?: Id
  id_language?: Id
  id_religion?: Id
  original_actor_asset?: string
  banner_background_id?: number
  banner_icon_id?: number
  past_rulers?: PastRecord[]
  total_kings?: number
  timestamp_alliance?: number
  timestamp_last_war?: number
  timestamp_new_conquest?: number
  timestamp_king_rule?: number
  timer_new_king?: number
}

export interface ClanData extends MetaRecord {
  motto?: string
  chief_id?: Id
  past_chiefs?: PastRecord[]
  founder_actor_id?: Id
  founder_actor_name?: string
  founder_kingdom_id?: Id
  founder_kingdom_name?: string
  founder_city_id?: Id
  founder_city_name?: string
  creator_species_id?: string
  creator_subspecies_id?: Id
  creator_subspecies_name?: string
  original_actor_asset?: string
}

export interface AllianceData extends MetaRecord {
  kingdoms?: Id[]
  motto?: string
  founder_actor_id?: Id
  founder_actor_name?: string
  founder_kingdom_id?: Id
  founder_kingdom_name?: string
  alliance_type?: number
  timestamp_member_joined?: number
}

export interface WarData extends MetaRecord {
  main_attacker?: Id
  main_defender?: Id
  list_attackers?: Id[]
  list_defenders?: Id[]
  past_attackers?: Id[]
  past_defenders?: Id[]
  died_attackers?: Id[]
  died_defenders?: Id[]
  started_by_kingdom_id?: Id
  started_by_kingdom_name?: string
  started_by_actor_id?: Id
  started_by_actor_name?: string
  winner?: number
  war_type?: string
  dead_attackers?: number
  dead_defenders?: number
}

export interface PlotData extends MetaRecord {
  plot_type_id?: string
  founder_id?: Id
  founder_name?: string
  id_initiator_actor?: Id
  id_initiator_city?: Id
  id_initiator_kingdom?: Id
  id_target_actor?: Id
  id_target_city?: Id
  id_target_kingdom?: Id
  id_target_alliance?: Id
  id_target_war?: Id
  forced?: boolean
  supporters?: Id[]
}

export interface RelationData extends BaseRecord {
  rel_id?: string
  kingdom1_id?: Id
  kingdom2_id?: Id
  timestamp_last_war_ended?: number
}

export interface CultureData extends MetaRecord {
  creator_id?: Id
  creator_city_id?: Id
  creator_clan_id?: Id
  creator_kingdom_id?: Id
  creator_subspecies_id?: Id
  creator_kingdom_name?: string
  creator_city_name?: string
  onomastics?: Record<string, unknown>
  name_template_set?: string
  parent_culture_id?: Id
  original_actor_asset?: string
}

export interface BookData extends BaseRecord {
  book_type?: string
  author_id?: Id
  author_clan_id?: Id
  author_kingdom_id?: Id
  author_kingdom_name?: string
  author_city_id?: Id
  author_city_name?: string
  language_id?: Id
  culture_id?: Id
  religion_id?: Id
  building_id?: Id
}

export interface SubspeciesData extends MetaRecord {
  species_id?: string
  biome_variant?: string
  skeleton_form_id?: Id
  parent_subspecies?: Id
  evolved_into_subspecies?: Id
  saved_chromosome_data?: unknown[]
  saved_actor_birth_traits?: string[]
}

export interface LanguageData extends MetaRecord {
  creator_id?: Id
  creator_city_id?: Id
  creator_clan_id?: Id
  creator_kingdom_id?: Id
  creator_subspecies_id?: Id
  creator_kingdom_name?: string
  creator_city_name?: string
}

export interface ReligionData extends LanguageData {}

export interface FamilyData extends MetaRecord {
  alpha_id?: Id
  main_founder_id_1?: Id
  main_founder_id_2?: Id
  founder_city_id?: Id
  founder_city_name?: string
  founder_kingdom_id?: Id
  founder_kingdom_name?: string
  subspecies_id?: Id
  species_id?: string
  original_family_1?: Id
  original_family_2?: Id
}

export interface ArmyData extends MetaRecord {
  id_city?: Id
  id_captain?: Id
  id_kingdom?: Id
  past_captains?: PastRecord[]
}

export interface ItemData extends BaseRecord {
  asset_id?: string
  material?: string
  durability?: number
  creator_id?: Id
  creator_kingdom_id?: Id
  by?: string
  from?: string
  kills?: number
  modifiers?: string[]
}

/** PlayerOptionData: a world law or an allowed world age. boolVal defaults to TRUE when omitted. */
export interface WorldLawEntry extends Extra {
  name: string
  boolVal?: boolean
  stringVal?: string
  intVal?: number
}

export interface MapStats extends Extra {
  name?: string
  description?: string
  player_name?: string
  player_mood?: string
  custom_data?: Record<string, unknown>
  world_time?: number
  history_current_year?: number
  world_age_id?: string
  world_age_slot_index?: number
  world_age_started_at?: number
  same_world_age_started_at?: number
  current_world_ages_duration?: number
  current_age_progress?: number
  is_world_ages_paused?: boolean
  world_ages_speed_multiplier?: number
  world_ages_slots?: string[]
  population?: number
  deaths?: number
  life_dna?: number
}

export interface SaveData extends Extra {
  saveVersion?: number
  width: number
  height: number
  hotkey_tabs_data?: Record<string, unknown>
  camera_pos_x?: number
  camera_pos_y?: number
  camera_zoom?: number
  mapStats?: MapStats
  worldLaws?: { list?: WorldLawEntry[]; [k: string]: unknown }
  tileMap: string[]
  tileArray: number[][]
  tileAmounts: number[][]
  fire?: number[]
  conwayEater?: number[]
  conwayCreator?: number[]
  frozen_tiles?: number[]
  tiles?: unknown[]
  actors_data?: ActorData[]
  buildings?: BuildingData[]
  kingdoms?: KingdomData[]
  cities?: CityData[]
  cultures?: CultureData[]
  clans?: ClanData[]
  alliances?: AllianceData[]
  wars?: WarData[]
  plots?: PlotData[]
  books?: BookData[]
  subspecies?: SubspeciesData[]
  families?: FamilyData[]
  armies?: ArmyData[]
  languages?: LanguageData[]
  religions?: ReligionData[]
  items?: ItemData[]
  relations?: RelationData[]
}

/** map.meta (MapMetaData). Zero counts are omitted by the game. */
export interface MapMeta extends Extra {
  saveVersion?: number
  width?: number
  height?: number
  mapStats?: MapStats
  cities?: number
  units?: number
  population?: number
  structures?: number
  mobs?: number
  vegetation?: number
  deaths?: number
  kingdoms?: number
  buildings?: number
  equipment?: number
  books?: number
  wars?: number
  alliances?: number
  families?: number
  clans?: number
  cultures?: number
  religions?: number
  languages?: number
  subspecies?: number
  favorites?: number
  favorite_items?: number
  cursed?: boolean
  modded?: boolean
  modsActive?: string[]
  timestamp?: number
}
