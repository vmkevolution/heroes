import { describe, expect, it } from "vitest";
import { applyCombatAction, createCombat, getUnitByUid, legalMoves, legalTargets, statsOf } from "./engine.ts";
import type { CombatAction, CombatState, Placement } from "./types.ts";

const scripted = (...values: number[]) => ({ kind: "scripted" as const, values });
const play = (s: CombatState, ...a: CombatAction[]) => a.reduce(applyCombatAction, s);
const active = (s: CombatState) => (s.phase.type === "activation" ? s.phase.uid : null);

type Spot = { unitId: string; variant: string; at: [number, number]; damage?: number };

/** A board with units on any space (positions are set after setup, which only checks the home rows). */
function board(attackers: Spot[], defenders: Spot[], dice: number[]): CombatState {
  const home = (row: number) => (_: Spot, i: number): Placement => ({ unitId: _.unitId, variant: _.variant, pos: { col: i, row } });
  const s = structuredClone(
    createCombat({
      attacker: attackers.map(home(1)),
      defender: defenders.map(home(3)),
      rng: scripted(...dice),
      options: { reactions: false },
    }),
  );
  [...attackers.map((x, i) => [`a${i + 1}-${x.unitId}`, x] as const), ...defenders.map((x, i) => [`d${i + 1}-${x.unitId}`, x] as const)].forEach(
    ([uid, x]) => {
      const u = getUnitByUid(s, uid);
      u.pos = { col: x.at[0], row: x.at[1] };
      u.damage = x.damage ?? 0;
    },
  );
  return s;
}

const attackEvents = (s: CombatState) => s.log.filter((e) => e.type === "attack");

describe("unit abilities (unit cards)", () => {
  it("Nagas ignore Retaliation Attacks", () => {
    let s = board([{ unitId: "nagas", variant: "few", at: [0, 1] }], [{ unitId: "gnolls", variant: "pack", at: [0, 2] }], [0]);
    s = play(s, { type: "attack", uid: "a1-nagas", targetUid: "d1-gnolls" });
    expect(attackEvents(s)).toHaveLength(1);
    expect(active(s)).toBe("d1-gnolls");
  });

  it("Marksmen (Pack) shoot a non-adjacent target twice", () => {
    let s = board([{ unitId: "marksmen", variant: "pack", at: [0, 0] }], [{ unitId: "goblins", variant: "few", at: [3, 3] }], [0, 0]);
    s = play(s, { type: "attack", uid: "a1-marksmen", targetUid: "d1-goblins" });
    expect(attackEvents(s)).toHaveLength(2);
    expect(s.phase).toMatchObject({ type: "over", winner: "attacker" });
  });

  it("Wolf Raiders attack again after the Retaliation", () => {
    let s = board([{ unitId: "wolf_raiders", variant: "pack", at: [1, 1] }], [{ unitId: "skeletons", variant: "few", at: [1, 2] }], [0, 0, 0]);
    s = play(s, { type: "attack", uid: "a1-wolf_raiders", targetUid: "d1-skeletons" });
    const ev = attackEvents(s);
    expect(ev.map((e) => (e.type === "attack" ? e.retaliation : null))).toEqual([false, true, false]);
    expect(s.phase).toMatchObject({ type: "over", winner: "attacker" });
  });

  it("Basilisks paralyze on a −1; Troglodytes (Pack) ignore it", () => {
    let s = board([{ unitId: "basilisks", variant: "few", at: [1, 1] }], [{ unitId: "gnolls", variant: "pack", at: [1, 2] }], [-1, 0]);
    s = play(s, { type: "attack", uid: "a1-basilisks", targetUid: "d1-gnolls" });
    expect(s.log.some((e) => e.type === "ability" && e.ability === "paralyze" && e.targetUid === "d1-gnolls")).toBe(true);
    let t = board([{ unitId: "basilisks", variant: "few", at: [1, 1] }], [{ unitId: "troglodytes", variant: "pack", at: [1, 2] }], [-1, 0]);
    t = play(t, { type: "attack", uid: "a1-basilisks", targetUid: "d1-troglodytes" });
    expect(t.log.some((e) => e.type === "ability" && e.ability === "paralyze")).toBe(false);
  });

  it("Haspids (Pack) leave 2 cubes: each activation of the target removes one for 1 damage", () => {
    let s = board([{ unitId: "haspids", variant: "pack", at: [1, 1] }], [{ unitId: "nagas", variant: "few", at: [1, 2] }], [-1, 0]);
    s = play(s, { type: "attack", uid: "a1-haspids", targetUid: "d1-nagas" });
    const nagas = getUnitByUid(s, "d1-nagas");
    expect(active(s)).toBe("d1-nagas");
    expect(nagas.poison).toBe(1);
    expect(nagas.damage).toBe(4 + 1);
  });

  it("Nix (Pack) never take more than 4 damage from one attack", () => {
    let s = board([{ unitId: "nagas", variant: "pack", at: [1, 1] }], [{ unitId: "nix", variant: "pack", at: [1, 2] }], [1]);
    s = play(s, { type: "attack", uid: "a1-nagas", targetUid: "d1-nix" });
    expect(getUnitByUid(s, "d1-nix").damage).toBe(4);
  });

  it("Phoenixes survive once per Combat with 1 HP", () => {
    let s = board([{ unitId: "nagas", variant: "pack", at: [1, 1] }], [{ unitId: "phoenixes", variant: "few", at: [1, 2], damage: 3 }], [1]);
    // The Phoenixes are faster: let them wait, then the Nagas (no Retaliation) strike.
    if (active(s) === "d1-phoenixes") s = play(s, { type: "end-activation", uid: "d1-phoenixes" });
    s = play(s, { type: "attack", uid: "a1-nagas", targetUid: "d1-phoenixes" });
    const p = getUnitByUid(s, "d1-phoenixes");
    expect(statsOf(p).hp - p.damage).toBe(1);
    expect(p.used).toContain("survive");
  });

  it("Mummies set the attacker's die to −1", () => {
    let s = board([{ unitId: "nagas", variant: "few", at: [1, 1] }], [{ unitId: "mummies", variant: "neutral", at: [1, 2] }], []);
    s = play(s, { type: "attack", uid: "a1-nagas", targetUid: "d1-mummies" });
    expect(getUnitByUid(s, "d1-mummies").damage).toBe(5 - 1 - 1);
  });

  it("Behemoths lower the target's Defense", () => {
    let s = board([{ unitId: "behemoths", variant: "few", at: [1, 1] }], [{ unitId: "nagas", variant: "few", at: [1, 2] }], [0, 0]);
    s = play(s, { type: "attack", uid: "a1-behemoths", targetUid: "d1-nagas" });
    expect(getUnitByUid(s, "d1-nagas").damage).toBe(6 - (2 - 1));
  });

  it("Gold Dragons also attack the unit behind the target with 2 Attack", () => {
    let s = board(
      [{ unitId: "gold_dragons", variant: "few", at: [1, 1] }],
      [
        { unitId: "goblins", variant: "few", at: [1, 2] },
        { unitId: "goblins", variant: "few", at: [1, 3] },
      ],
      [0, 0],
    );
    s = play(s, { type: "attack", uid: "a1-gold_dragons", targetUid: "d1-goblins" });
    expect(s.units.some((u) => u.uid === "d1-goblins")).toBe(false);
    expect(getUnitByUid(s, "d2-goblins").damage).toBe(2);
  });

  it("Dendroids hold enemy units that start their activation next to them", () => {
    const s = board([{ unitId: "goblins", variant: "few", at: [1, 1] }], [{ unitId: "dendroids", variant: "pack", at: [1, 2] }], []);
    expect(active(s)).toBe("a1-goblins");
    // Setup placed the goblins elsewhere: start a fresh activation at the new spot.
    const again = structuredClone(s);
    again.units.forEach((u) => (u.activated = false));
    again.phase = { type: "round-end" };
    again.options.neutralSide = "defender";
    const next = play(again, { type: "continue" });
    expect(active(next)).toBe("a1-goblins");
    expect(legalMoves(next, "a1-goblins")).toEqual([]);
    expect(legalTargets(next, "a1-goblins")).toContain("d1-dendroids");
  });

  it("Halflings roll 2 dice, keep the higher one and ignore combat penalties", () => {
    let s = board([{ unitId: "halflings", variant: "neutral", at: [1, 1] }], [{ unitId: "goblins", variant: "few", at: [1, 2] }], [-1, 1, 0]);
    s = play(s, { type: "attack", uid: "a1-halflings", targetUid: "d1-goblins" });
    const first = attackEvents(s)[0]!;
    expect(first).toMatchObject({ rolls: [-1, 1], roll: 1, damage: 3 });
  });

  it("Sorceresses (Pack) put a Weakness token for 2 Combat Rounds", () => {
    let s = board([{ unitId: "sorceresses", variant: "pack", at: [0, 0] }], [{ unitId: "nagas", variant: "few", at: [3, 3] }], [0]);
    s = play(s, { type: "attack", uid: "a1-sorceresses", targetUid: "d1-nagas" });
    const nagas = getUnitByUid(s, "d1-nagas");
    expect(statsOf(nagas).attack).toBe(5 - 1);
    expect(nagas.timed).toEqual([{ stat: "attack", amount: -1, until: 2 }]);
  });
});
