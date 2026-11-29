import { describe, expect, it } from "vitest";
import { applyCombatAction, createCombat, getUnitByUid, hasRangedPenalty, IllegalAction, legalMoves, legalTargets, legalWallTargets } from "./engine.ts";
import { aiUnitAction } from "./ai.ts";
import type { CombatAction, CombatState } from "./types.ts";

const scripted = (...values: number[]) => ({ kind: "scripted" as const, values });
const play = (s: CombatState, ...a: CombatAction[]) => a.reduce(applyCombatAction, s);
const active = (s: CombatState) => (s.phase.type === "activation" ? s.phase.uid : null);
const passBoth = (s: CombatState) => play(s, { type: "pass", side: "attacker" }, { type: "pass", side: "defender" });

/** Halberdiers (Init 4) attack a Town held by Marksmen (Init 4) and Zombies (Init 3); Gate in column 1. */
const siege = (tower = true, values: number[] = []) =>
  createCombat({
    attacker: [{ unitId: "halberdiers", variant: "few", pos: { col: 0, row: 1 } }],
    defender: [
      { unitId: "marksmen", variant: "few", pos: { col: 0, row: 4 } },
      { unitId: "zombies", variant: "few", pos: { col: 1, row: 3 } },
    ],
    siege: { gateCol: 1, tower },
    rng: scripted(...values),
  });

describe("Siege Combat (p. 46–47)", () => {
  it("puts 3 Walls and the Gate across the middle row and the Arrow Tower beside the board", () => {
    const s = siege();
    expect(s.walls!.map((w) => w.kind)).toEqual(["wall", "gate", "wall", "wall"]);
    expect(s.units.some((u) => u.unitId === "arrow_tower" && u.side === "defender")).toBe(true);
    // The Arrow Tower (Initiative 9) acts first.
    expect(active(s)).toBe("d0-arrow_tower");
  });

  it("Walls block the attacker; the Gate is no Obstacle to the defender", () => {
    let s = play(siege(), { type: "end-activation", uid: "d0-arrow_tower" });
    expect(active(s)).toBe("a1-halberdiers");
    expect(legalMoves(s, "a1-halberdiers").every((p) => p.row < 2)).toBe(true);
    s = play(s, { type: "end-activation", uid: "a1-halberdiers" }, { type: "end-activation", uid: "d1-marksmen" });
    expect(active(s)).toBe("d2-zombies");
    expect(legalMoves(s, "d2-zombies")).toContainEqual({ col: 1, row: 2 }); // onto the Gate
    expect(legalMoves(s, "d2-zombies")).not.toContainEqual({ col: 0, row: 2 });
  });

  it("an adjacent unit destroys a Wall with its attack: always, without dice", () => {
    let s = play(siege(), { type: "end-activation", uid: "d0-arrow_tower" });
    expect(legalWallTargets(s, "a1-halberdiers")).toEqual([0]);
    s = play(s, { type: "attack-wall", uid: "a1-halberdiers", col: 0 });
    expect(s.walls![0]!.destroyed).toBe(true);
    expect(active(s)).toBe("d1-marksmen");
    expect(() => play(s, { type: "attack-wall", uid: "d1-marksmen", col: 2 })).toThrow(IllegalAction);
  });

  it("a defending unit behind a standing Wall takes 1 less damage from the other side (p. 47)", () => {
    // Marksmen (Attack 2) shoot from the attacker's side at Halberdiers (Defense 1) behind the Gate: 2 + 1 − 1 − 1 = 1.
    let s = createCombat({
      attacker: [{ unitId: "marksmen", variant: "pack", pos: { col: 3, row: 0 } }],
      defender: [{ unitId: "halberdiers", variant: "few", pos: { col: 1, row: 3 } }],
      siege: { gateCol: 1, tower: false },
      rng: scripted(1),
    });
    s = play(s, { type: "attack", uid: "a1-marksmen", targetUid: "d1-halberdiers" });
    s = passBoth(s);
    expect(getUnitByUid(s, "d1-halberdiers").damage).toBe(1);
  });

  it("only Ranged attacks reach the Arrow Tower, with no ranged penalty either way", () => {
    const s = createCombat({
      attacker: [
        { unitId: "marksmen", variant: "few", pos: { col: 0, row: 0 } },
        { unitId: "halberdiers", variant: "few", pos: { col: 1, row: 1 } },
      ],
      defender: [{ unitId: "zombies", variant: "few", pos: { col: 3, row: 4 } }],
      siege: { gateCol: 1, tower: true },
      rng: scripted(),
    });
    const tower = getUnitByUid(s, "d0-arrow_tower");
    const marksmen = getUnitByUid(s, "a1-marksmen");
    expect(hasRangedPenalty(s, tower, marksmen)).toBe(false);
    expect(hasRangedPenalty(s, marksmen, tower)).toBe(false);
    const towerTurn = legalTargets(s, "d0-arrow_tower");
    expect(towerTurn).toContain("a1-marksmen");
  });

  it("the attacker wins without destroying the Arrow Tower", () => {
    let s = createCombat({
      attacker: [{ unitId: "halberdiers", variant: "pack", pos: { col: 1, row: 1 } }],
      defender: [{ unitId: "skeletons", variant: "few", pos: { col: 1, row: 3 } }],
      siege: { gateCol: 1, tower: true },
      rng: scripted(-1, 1),
    });
    s = structuredClone(s);
    getUnitByUid(s, "d1-skeletons").pos = { col: 1, row: 2 }; // standing on the Gate
    // The Tower shoots first, then the Halberdiers (Init 5) attack the Skeletons standing on the Gate.
    s = play(s, { type: "attack", uid: "d0-arrow_tower", targetUid: "a1-halberdiers" });
    s = passBoth(s);
    expect(active(s)).toBe("a1-halberdiers");
    s = play(s, { type: "attack", uid: "a1-halberdiers", targetUid: "d1-skeletons" });
    s = passBoth(s);
    expect(s.phase).toMatchObject({ type: "over", winner: "attacker" });
  });

  it("the Arrow Tower falls when all Walls and the Gate are destroyed", () => {
    let s = siege(true);
    s = structuredClone(s);
    for (const w of s.walls!) if (w.col !== 0) w.destroyed = true;
    s = play(s, { type: "end-activation", uid: "d0-arrow_tower" }, { type: "attack-wall", uid: "a1-halberdiers", col: 0 });
    expect(s.units.some((u) => u.unitId === "arrow_tower")).toBe(false);
  });

  it("AI attackers with no enemy in reach go for the closest Wall (p. 48)", () => {
    const s = play(siege(), { type: "end-activation", uid: "d0-arrow_tower" });
    expect(aiUnitAction(s, "a1-halberdiers")).toEqual({ type: "attack-wall", uid: "a1-halberdiers", col: 0 });
  });
});
