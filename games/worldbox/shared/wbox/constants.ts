export const CHUNK_SIZE = 64
export const ZONE_SIZE = 8
export const ZONES_PER_CHUNK = CHUNK_SIZE / ZONE_SIZE

/** Entity collections paired with their mapStats monotonic id counter */
export const ENTITY_COUNTERS = {
  actors_data: 'id_unit',
  buildings: 'id_building',
  kingdoms: 'id_kingdom',
  cities: 'id_city',
  cultures: 'id_culture',
  clans: 'id_clan',
  alliances: 'id_alliance',
  wars: 'id_war',
  plots: 'id_plot',
  books: 'id_book',
  subspecies: 'id_subspecies',
  families: 'id_family',
  armies: 'id_army',
  languages: 'id_language',
  religions: 'id_religion',
  items: 'id_item',
  relations: 'id_diplomacy',
} as const

export type EntitySection = keyof typeof ENTITY_COUNTERS
export const ENTITY_SECTIONS = Object.keys(ENTITY_COUNTERS) as EntitySection[]

/** Flat tile index lists (idx = y * width_tiles + x) */
export const FLAT_TILE_KEYS = ['fire', 'frozen_tiles', 'conwayEater', 'conwayCreator'] as const
export type FlatTileKey = (typeof FLAT_TILE_KEYS)[number]

export const SUMMED_STATS = [
  'housesBuilt',
  'housesDestroyed',
  'population',
  'creaturesBorn',
  'creaturesCreated',
  'subspeciesCreated',
  'subspeciesExtinct',
  'languagesCreated',
  'languagesForgotten',
  'booksWritten',
  'booksRead',
  'booksBurnt',
  'culturesCreated',
  'culturesForgotten',
  'religionsCreated',
  'religionsForgotten',
  'kingdomsCreated',
  'kingdomsDestroyed',
  'citiesCreated',
  'citiesConquered',
  'citiesRebelled',
  'citiesDestroyed',
  'alliancesMade',
  'alliancesDissolved',
  'warsStarted',
  'peacesMade',
  'familiesCreated',
  'familiesDestroyed',
  'armiesCreated',
  'armiesDestroyed',
  'clansCreated',
  'clansDestroyed',
  'plotsStarted',
  'plotsSucceeded',
  'plotsForgotten',
  'deaths',
  'deaths_age',
  'deaths_hunger',
  'deaths_eaten',
  'deaths_acid',
  'deaths_fire',
  'deaths_divine',
  'deaths_weapon',
  'deaths_gravity',
  'deaths_drowning',
  'deaths_water',
  'deaths_explosion',
] as const

/** Highest save format this library understands. The game refuses saveVersion < 16 ("15 is not supported"). */
export const SUPPORTED_SAVE_VERSION = 17

/**
 * Past this many units (map.meta "units") a world starts to struggle and can freeze the game:
 * slot cards warn and the world editor suggests thinning out wild creatures.
 */
export const CROWDED_UNITS = 20000
