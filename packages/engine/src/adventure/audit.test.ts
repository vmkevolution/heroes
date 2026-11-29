import { describe, expect, it } from "vitest";
import { applyAdventureAction, getHero, getPlayer, IllegalAction, legalMoves } from "./engine.ts";
import { setupAdventure } from "./scenario.ts";
import { canUseTownActions } from "./town.ts";
import type { AdventureAction, AdventureState, Hero } from "./types.ts";

const fresh = () =>
  setupAdventure({
    layout: "hunt-2",
    players: [
      { name: "Alice", faction: "castle", hero: "catherine" },
      { name: "Bob", faction: "dungeon", hero: "alamar" },
    ],
    seed: 11,
    difficulty: "impossible",
  });

const play = (s: AdventureState, ...actions: AdventureAction[]) => actions.reduce(applyAdventureAction, s);

function edit(s: AdventureState, f: (draft: AdventureState) => void): AdventureState {
  const next = structuredClone(s);
  f(next);
  return next;
}

function secondary(owner: string, pos: Hero["pos"]): Hero {
  return { id: `${owner}-secondary`, owner, kind: "secondary", pos, lastVisited: pos, mp: 2, bonusMp: 0, experience: 0 };
}

/** An empty face-up neighbour of a Hero's Field. */
function freeNeighbor(s: AdventureState, heroId: string) {
  return legalMoves(s, heroId)[0]!;
}

describe("Town Actions during any player's Turn (p. 18)", () => {
  it("lets Alice build during Bob's Turn, but not while a Combat is being fought", () => {
    let s = play(fresh(), { type: "end-turn" });
    expect(s.players[s.current]!.id).toBe("p2");
    s = edit(s, (d) => {
      getPlayer(d, "p1").resources = { gold: 99, buildingMaterials: 99, valuables: 99 };
    });
    expect(canUseTownActions(s, "p1")).toBe(true);
    s = play(s, { type: "build", slot: "dwelling_silver", player: "p1" });
    expect(getPlayer(s, "p1").town.buildings).toContain("dwelling_silver");
    const fighting = edit(s, (d) => {
      d.phase = { type: "combat", context: { attackerHero: "p2-main", foe: { kind: "hero", heroId: "p1-main" }, picks: {}, placements: {} }, combat: null as never };
    });
    expect(canUseTownActions(fighting, "p1")).toBe(false);
  });

  it("is open in reaction to a Combat announcement, before anyone places units (p. 18)", () => {
    const s = edit(fresh(), (d) => {
      d.phase = { type: "combat-setup", context: { attackerHero: "p1-main", foe: { kind: "hero", heroId: "p2-main" }, picks: {}, placements: {} }, side: "attacker" };
    });
    expect(canUseTownActions(s, "p2")).toBe(true);
    const placed = edit(s, (d) => {
      (d.phase as Extract<AdventureState["phase"], { type: "combat-setup" }>).side = "defender";
      (d.phase as Extract<AdventureState["phase"], { type: "combat-setup" }>).context.placements = { attacker: [] };
    });
    expect(canUseTownActions(placed, "p2")).toBe(false);
  });
});

describe("allied Heroes (p. 17)", () => {
  it("move through each other without stopping or visiting", () => {
    const base = fresh();
    const spot = freeNeighbor(base, "p1-main");
    let s = edit(base, (d) => {
      d.heroes.push(secondary("p1", spot));
    });
    expect(legalMoves(s, "p1-main")).toContainEqual(spot);
    s = play(s, { type: "move", heroId: "p1-main", to: spot });
    expect(getHero(s, "p1-main").pos).toEqual(spot);
    // Stopping there is not allowed, and the next MP must move one of them away.
    expect(() => play(s, { type: "end-turn" })).toThrow(/allied Hero/);
    expect(legalMoves(s, "p1-main").length).toBeGreaterThan(0);
    const away = legalMoves(s, "p1-main")[0]!;
    s = play(s, { type: "move", heroId: "p1-main", to: away });
    expect(() => play(s, { type: "end-turn" })).not.toThrow();
  });

  it("cannot be entered with the last Movement Point", () => {
    const base = fresh();
    const spot = freeNeighbor(base, "p1-main");
    const s = edit(base, (d) => {
      d.heroes.push(secondary("p1", spot));
      getHero(d, "p1-main").mp = 1;
    });
    expect(legalMoves(s, "p1-main")).not.toContainEqual(spot);
  });
});

describe("Morale (p. 19)", () => {
  it("spends the Positive Morale Token to draw a card", () => {
    const s = edit(fresh(), (d) => {
      getPlayer(d, "p1").morale = 1;
    });
    const before = getPlayer(s, "p1").hand.length;
    const after = play(s, { type: "morale", player: "p1", use: "draw" });
    expect(getPlayer(after, "p1").hand).toHaveLength(before + 1);
    expect(getPlayer(after, "p1").morale).toBe(0);
    expect(() => play(after, { type: "morale", player: "p1", use: "draw" })).toThrow(IllegalAction);
  });

  it("spends it to discard cards and draw as many", () => {
    const s = edit(fresh(), (d) => {
      getPlayer(d, "p1").morale = 1;
    });
    const hand = getPlayer(s, "p1").hand;
    const after = play(s, { type: "morale", player: "p1", use: "cycle", discard: [0, 1] });
    expect(getPlayer(after, "p1").hand).toHaveLength(hand.length);
    expect(getPlayer(after, "p1").discard.slice(-2).sort()).toEqual([hand[0], hand[1]].sort());
  });

  it("a second Negative Morale discards the hand at the end of the Turn instead", () => {
    let s = edit(fresh(), (d) => {
      getPlayer(d, "p1").morale = -1;
    });
    s = play(s, { type: "adjust", player: "p1", morale: -1 });
    expect(getPlayer(s, "p1").morale).toBe(-1);
    expect(getPlayer(s, "p1").moraleDiscard).toBe(true);
    const hand = getPlayer(s, "p1").hand.length;
    expect(hand).toBeGreaterThan(0);
    s = play(s, { type: "end-turn" });
    expect(getPlayer(s, "p1").hand).toHaveLength(0);
    expect(getPlayer(s, "p1").moraleDiscard).toBe(false);
  });

  it("Positive Morale removes the Negative Token", () => {
    const s = edit(fresh(), (d) => {
      getPlayer(d, "p1").morale = -1;
    });
    expect(getPlayer(play(s, { type: "adjust", player: "p1", morale: 1 }), "p1").morale).toBe(0);
  });
});

describe("Secondary Heroes (p. 40, 44)", () => {
  it("may be defeated at once instead of fighting; the attacker takes a Faction Cube", () => {
    const base = fresh();
    const spot = freeNeighbor(base, "p1-main");
    let s = edit(base, (d) => {
      d.heroes.push(secondary("p2", spot));
    });
    s = play(s, { type: "move", heroId: "p1-main", to: spot });
    expect(s.phase.type).toBe("combat-setup");
    s = play(s, { type: "yield" });
    expect(s.heroes.some((h) => h.id === "p2-secondary")).toBe(false);
    expect(getPlayer(s, "p1").factionCubes).toContain("p2");
    expect(s.phase.type).not.toBe("combat-setup");
  });

  it("a Main Hero cannot yield", () => {
    const base = fresh();
    const s = edit(base, (d) => {
      d.phase = { type: "combat-setup", context: { attackerHero: "p1-main", foe: { kind: "hero", heroId: "p2-main" }, picks: {}, placements: {} }, side: "attacker" };
    });
    expect(() => play(s, { type: "yield" })).toThrow(/Secondary/);
  });
});

