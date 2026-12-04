// WorldBox saveVersion 17 (.wbox) library: load/save, tiles, summaries, rendering, stitching,
// templates, editing and save-slot handling. Pure TypeScript on Node built-ins (no Electron).

export * from './constants'
export * from './types'
export { TileGrid, decodeTiles, encodeTiles, applyTiles, type EncodedTiles } from './tiles'
export { parseWbox, serializeWbox, readWboxFile, writeWboxFile, writeFileAtomic, summarizeSave, type SaveSummary, type KingdomSummary, type WarSummary } from './io'
export { encodePng, decodePng, type DecodedPng } from './png'
export {
  renderMapRgb,
  renderMapPng,
  renderGamePreview,
  renderSlotPreviews,
  downscaleRgba,
  tileColor,
  gameTileColor,
  isWaterTile,
  TILE_COLORS,
  OVERLAY_COLORS,
  KINGDOM_PALETTE,
  type RenderOptions,
  type RgbImage,
  type RgbaImage,
} from './render'
export { stitchWorlds, verifySave, computePlacements, type StitchOptions, type StitchLayout, type DiplomacyPreset } from './stitch'
export { TEMPLATE_SPECS, TEMPLATE_TILES, TEMPLATE_CHUNKS, generateTemplateWorld, isTemplateId, listTemplates, assembleBlankSave, type TemplateSpec } from './templates'
export { PyRandom } from './pycompat'
export * from './edit'
export * from './slots'
export * from './life'
export { checkWorld, repairWorld, catalogFrom, catalogFromInput, type CatalogInput, type AssetCatalog, type AssetKind, type MissingAsset, type WorldCheck, type RepairResult } from './repair'
