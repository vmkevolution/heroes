/**
 * Astrologers Proclaim cards (p. 15): drawn at the start of every even Round. Their immediate effects
 * are resolved here; lasting ones are looked up by the code they change through `astro()`.
 */
import { getVariant, type School } from "@heroes/data";
import { drawCards, gainExperience, isRemovable } from "./cardplay.ts";
import { changeMorale, gain, log } from "./core.ts";
import { rollResourceDie, rollTreasureDie, shuffle } from "./dice.ts";
import type { AdventureState, Op, Player, Task } from "./types.ts";
import { isAiHero } from "./aihero.ts";

/** Cards the engine resolves by itself (the others are shown to the players). */
export const AUTOMATED_ASTROLOGERS = new Set([
  "annoying_lizard",
  "battalions_stallion",
  "big_cleanup",
  "blue_sky",
  "crag_hack",
  "crazy_wizard",
  "dancing_imp",
  "dead_silence",
  "destruction",
  "fancy_pixie",
  "fluffy_rabbit",
  "friendly_beaver",
  "gold_dragon",
  "greedy_dragon",
  "grim_warlock",
  "hero",
  "isras_friends",
  "mages",
  "magic_tortoise",
  "merry_leprechaun",
  "pirates",
  "plane_between_planes",
  "profuse_growth",
  "restart",
  "sanctuary",
  "scorched_ground",
  "society",
  "spells",
  "terrible_plague",
  "white_raven",
  "wild_debauchery",
]);

/** Whether the current Astrologers card is `id` (its effect lasts until the next Astrologers' Round). */
export const astro = (state: AdventureState, id: string) => state.astrologers.current === id;

/** "During this round" cards: only in the Round the card was drawn. */
export const astroThisRound = (state: AdventureState, id: string) => astro(state, id) && state.astrologers.round === state.round;

/** Marks a once-only use of the current card; true the first time `key` is used. */
export function astroOnce(state: AdventureState, key: string): boolean {
  const used = (state.effects.used ??= []);
  if (used.includes(key)) return false;
  used.push(key);
  return true;
}

/** Blue Sky, Scorched Ground: Spells of two Schools are cast at +1 Power. */
export function astroSchoolPower(state: AdventureState, school: School | null): number {
  if (!school) return 0;
  if (astro(state, "blue_sky") && (school === "air" || school === "water")) return 1;
  if (astro(state, "scorched_ground") && (school === "earth" || school === "fire")) return 1;
  return 0;
}

/** Profuse Growth (+1) and Restart (−2, to a minimum of 4) change the Hand Limit. */
export function astroHandLimit(state: AdventureState, base: number): number {
  if (astro(state, "profuse_growth")) return base + 1;
  if (astro(state, "restart")) return Math.max(4, base - 2);
  return base;
}

/** "If you draw this card on the first Astrologers' round, discard it and draw another." */
const NOT_FIRST = new Set(["friendly_beaver", "restart"]);

export function drawAstrologers(state: AdventureState) {
  const a = state.astrologers;
  state.effects.extraMp = 0;
  state.effects.used = [];
  for (;;) {
    if (a.deck.length === 0) return;
    const card = a.deck.shift()!;
    if (NOT_FIRST.has(card) && a.drawn === 0) {
      a.deck.push(card);
      continue;
    }
    a.drawn += 1;
    a.current = card;
    a.round = state.round;
    log(state, { type: "astrologers", card });
    resolveAstrologers(state, card);
    return;
  }
}

/** Players with a hand of Might & Magic cards (AI Heroes play from the AI deck instead). */
const players = (state: AdventureState) => state.players.filter((p) => !p.eliminated && !isAiHero(state, p.id));

function resolveAstrologers(state: AdventureState, card: string) {
  const income = (r: "gold" | "valuables", n: number) => (state.effects.nextIncome[r] = (state.effects.nextIncome[r] ?? 0) + n);
  const choice = (p: Player, times = 1) => {
    for (let i = 0; i < times; i++) state.queue.push({ kind: "choice", player: p.id, source: `astro:${card}`, options: [], astro: card });
  };
  switch (card) {
    case "battalions_stallion":
      state.effects.extraMp = 1;
      return;
    case "magic_tortoise":
      state.effects.extraMp = -1;
      return;
    case "fancy_pixie":
      for (const p of state.players) if (!p.eliminated) changeMorale(state, p, +1);
      return;
    case "society":
      for (const p of state.players) if (!p.eliminated) changeMorale(state, p, -1);
      return;
    case "friendly_beaver":
      for (const m of Object.values(state.marks)) m.blackCube = false;
      return;
    case "gold_dragon":
      income("gold", 5);
      return;
    case "wild_debauchery":
      income("gold", -5);
      return;
    case "greedy_dragon":
      income("valuables", -1);
      return;
    case "merry_leprechaun":
      income("valuables", 1);
      return;
    case "annoying_lizard":
      // Artifact and Spell cards in hand go back into the deck, then as many cards are drawn.
      for (const p of players(state)) {
        const back = p.hand.filter((c) => c.startsWith("artifact:") || c.startsWith("spell:"));
        if (back.length === 0) continue;
        p.hand = p.hand.filter((c) => !back.includes(c));
        p.deck.push(...back);
        state.rng = shuffle(p.deck, state.rng);
        drawCards(state, p, back.length);
      }
      return;
    case "big_cleanup":
      for (const p of players(state)) {
        const n = p.hand.length;
        p.discard.push(...p.hand);
        p.hand = [];
        drawCards(state, p, n);
      }
      return;
    case "destruction":
      for (const p of state.players) {
        if (p.eliminated || !p.permanent) continue;
        (p.removed ??= []).push(p.permanent);
        log(state, { type: "remove-card", player: p.id, card: p.permanent });
        p.permanent = null;
        gain(state, p.id, { gold: 5 });
      }
      return;
    case "white_raven":
      for (const p of state.players) {
        if (p.eliminated) continue;
        const [face, rng] = rollResourceDie(state.rng);
        state.rng = rng;
        log(state, { type: "dice", die: "resource", faces: [face] });
        gain(state, p.id, { [face.resource]: face.amount });
      }
      return;
    case "fluffy_rabbit":
      for (const p of state.players) {
        if (p.eliminated) continue;
        const [face, rng] = rollTreasureDie(state.rng);
        state.rng = rng;
        log(state, { type: "dice", die: "treasure", faces: [face] });
        treasure(state, p, face);
      }
      return;
    case "dancing_imp":
    case "isras_friends":
    case "terrible_plague":
      for (const p of players(state)) choice(p);
      return;
    case "hero":
    case "plane_between_planes":
      for (const p of players(state)) choice(p, 2);
      return;
  }
}

function treasure(state: AdventureState, p: Player, face: ReturnType<typeof rollTreasureDie>[0]) {
  const hero = state.heroes.find((h) => h.owner === p.id && h.kind === "main");
  if (face === "experience") {
    if (hero) gainExperience(state, hero, 1);
  } else if (face === "artifact") {
    state.queue.push({ kind: "search", player: p.id, deck: "artifact", n: 2, source: "astro:fluffy_rabbit" });
  } else {
    const faces = [];
    for (let i = 0; i < (face === "resource2" ? 2 : 1); i++) {
      const [f, rng] = rollResourceDie(state.rng);
      state.rng = rng;
      faces.push(f);
    }
    log(state, { type: "dice", die: "resource", faces });
    if (faces.length === 1) gain(state, p.id, { [faces[0]!.resource]: faces[0]!.amount });
    else {
      const options: Op[] = faces.map((f) => ({ op: "gain", resources: { [f.resource]: f.amount } }));
      state.queue.push({ kind: "choice", player: p.id, source: "astro:fluffy_rabbit", options });
    }
  }
}

/** Options of an Astrologers choice, built when it comes up (the hand may have changed since the draw). */
export function astroOptions(state: AdventureState, p: Player, task: Extract<Task, { kind: "choice" }>): Op[] {
  const none: Op = { op: "none" };
  const stats = (cost?: number): Op[] => {
    const out: Op[] = [];
    p.hand.forEach((c, i) => {
      if (c.startsWith("stat:")) out.push({ op: "stat", stat: c.slice(5) as "attack", empowered: true, replaceHandIndex: i, cost });
    });
    return out;
  };
  switch (task.astro) {
    case "dancing_imp": {
      const out = stats();
      p.discard.forEach((c, i) => {
        if (c.startsWith("stat:")) out.push({ op: "stat", stat: c.slice(5) as "attack", empowered: true, replaceDiscardIndex: i });
      });
      return out.length ? [...out, none] : [];
    }
    case "hero": {
      // Pay 4 gold to swap a Statistic card in hand for its Empowered version, up to twice.
      if (p.resources.gold < 4) return [];
      const out = stats(4);
      return out.length ? [...out, none] : [];
    }
    case "plane_between_planes": {
      const out: Op[] = [];
      p.hand.forEach((c, i) => {
        if (isRemovable(p, c)) out.push({ op: "remove", handIndex: i });
      });
      p.discard.forEach((c, i) => {
        if (isRemovable(p, c)) out.push({ op: "remove-discard", index: i });
      });
      return out.length ? [...out, none] : [];
    }
    case "isras_friends": {
      const out: Op[] = [];
      p.army.forEach((u, i) => {
        if (u.variant !== "few") return;
        const cost = getVariant(u.unitId, "pack").cost;
        if (!cost) return;
        const half = (n?: number) => Math.ceil((n ?? 0) / 2);
        const price = { gold: half(cost.gold), valuables: half(cost.valuables), buildingMaterials: half(cost.buildingMaterials) };
        if (p.resources.gold < price.gold || p.resources.valuables < price.valuables || p.resources.buildingMaterials < price.buildingMaterials) return;
        out.push({ op: "reinforce", armyIndex: i, cost: 0, price });
      });
      return out.length ? [...out, none] : [];
    }
    case "terrible_plague": {
      const out: Op[] = [];
      p.army.forEach((u, i) => {
        if (u.variant === "pack") out.push({ op: "flip-few", armyIndex: i });
      });
      return out;
    }
  }
  return task.options;
}
