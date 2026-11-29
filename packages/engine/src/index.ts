export * from "./rng.ts";
export * from "./combat/types.ts";
export * from "./combat/board.ts";
export * from "./combat/engine.ts";
export * from "./combat/setup.ts";
export * from "./combat/spells.ts";
export * from "./adventure/hex.ts";
export * from "./adventure/types.ts";
export * from "./adventure/dice.ts";
export * from "./adventure/locations.ts";
export * from "./adventure/scenario.ts";
export {
  applyAdventureAction,
  actingPlayer,
  canRevisit,
  currentPlayer,
  discoverableTiles,
  fieldAt,
  getHero,
  getPlayer,
  heroLevel,
  legalMoves as legalHeroMoves,
  levelFor,
  marksAt,
  placementSlots,
  sidePlayer,
  tileHexes,
  totalMp,
  canReinforceAtSettlement,
  sharesField,
  siegeDefenses,
  type FieldInfo,
} from "./adventure/engine.ts";
export * from "./adventure/cards.ts";
export { AUTOMATED_ASTROLOGERS, astroHandLimit } from "./adventure/astrologers.ts";
export { UNIT_MAP_ABILITIES } from "./adventure/unitmap.ts";
export { SPECIAL_USES } from "./adventure/buildings.ts";
export { CARD_EFFECTS, cardNeeds, cardPower, type CardFx, type CardNeeds } from "./adventure/cardfx.ts";
export {
  cardSide,
  expertLimit,
  handLimit,
  isRemovable,
  mainHero,
  playerLevel,
} from "./adventure/cardplay.ts";
export {
  buildable,
  canAfford,
  canReinforce,
  canUseSpellBook,
  canUseTownActions,
  HIRE_COST,
  hireSpots,
  recruitable,
  TRADE_RATES,
} from "./adventure/town.ts";
export * from "./adventure/net.ts";
export { armyPower, automatedAction, botAction, combatBotAction } from "./adventure/bot.ts";
export { AI_CARDS, aiMod, defaultAiHero, isAiHero, type AiHeroSetup, type AiHeroState, type AiCardId } from "./adventure/aihero.ts";
export * from "./combat/ai.ts";
