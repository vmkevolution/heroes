import { useState } from "react";
import { getTown, getVariant, units, type BuildingSlot, type Resource } from "@heroes/data";
import {
  buildable,
  cardInfo,
  fieldAt,
  SPECIAL_USES,
  canAfford,
  canReinforce,
  canUseSpellBook,
  canUseTownActions,
  HIRE_COST,
  hireSpots,
  recruitable,
  type AdventureAction,
  type AdventureState,
  type Player,
} from "@heroes/engine";
import { useI18n } from "../../i18n.tsx";
import { assetImage, cardImage, unitName } from "../../cards.ts";
import { CardText, RES_ICON, TradePanel } from "../CardsPanels.tsx";

const RESOURCES: Resource[] = ["gold", "buildingMaterials", "valuables"];
type Res = Record<Resource, number>;

/** Dwellings are built in order: Silver needs Bronze, Gold needs Silver (p. 30). */
const PREREQUISITE: Partial<Record<BuildingSlot, BuildingSlot>> = {
  dwelling_silver: "dwelling_bronze",
  dwelling_gold: "dwelling_silver",
};
const TIER: Partial<Record<BuildingSlot, string>> = { dwelling_bronze: "bronze", dwelling_silver: "silver", dwelling_gold: "gold" };

const H: BuildingSlot = "city_hall";
const C: BuildingSlot = "citadel";
const G: BuildingSlot = "mage_guild";
const B: BuildingSlot = "dwelling_bronze";
const S: BuildingSlot = "dwelling_silver";
const O: BuildingSlot = "dwelling_gold";
const S1: BuildingSlot = "special_1";
const S2: BuildingSlot = "special_2";

/**
 * The seven columns of each printed Town Board, left to right, with the buildings drawn in them
 * (one column always holds two). Read from the board images: names on the empty side, icons on the full side.
 */
const BOARD: Record<string, BuildingSlot[][]> = {
  castle: [[S1], [H], [B, S2], [O], [S], [C], [G]],
  dungeon: [[B], [G, S2], [H], [C], [S], [S1], [O]],
  stronghold: [[H], [S], [S1], [B, S2], [C], [G], [O]],
  conflux: [[H], [S1], [G], [S], [O], [C], [B, S2]],
  cove: [[S1], [H], [B, S2], [G], [O], [C], [S]],
  rampart: [[B], [C, S2], [S], [G], [H], [S1], [O]],
  tower: [[H], [O], [B], [C], [S1], [S], [G, S2]],
  inferno: [[H], [S1], [B, S2], [C], [O], [S], [G]],
  necropolis: [[B], [S], [S2], [C], [G, S1], [H], [O]],
  fortress: [[G], [S], [B, S2], [H], [C], [S1], [O]],
};
const DEFAULT_BOARD: BuildingSlot[][] = [[H], [C], [G], [B], [S], [O], [S1, S2]];

/** Panorama area of the 640 × 467 board image. */
const IMG_W = 640;
const IMG_H = 467;
const PANO = { x: 28, y: 38, w: 584, h: 180 };
const COL_W = PANO.w / 7;
const pct = (n: number) => `${n.toFixed(3)}%`;

function dwellingUnits(faction: string, slot: BuildingSlot) {
  const tier = TIER[slot];
  if (!tier) return [];
  return units.filter((u) => u.variants.some((v) => v.key === "few" && v.origin === "faction" && v.faction === faction && v.tier === tier));
}

function sum(costs: (Partial<Res> | null | undefined)[]): Res {
  const total: Res = { gold: 0, buildingMaterials: 0, valuables: 0 };
  for (const c of costs) for (const r of RESOURCES) total[r] += c?.[r] ?? 0;
  return total;
}

function Cost({ cost, have }: { cost: Partial<Res>; have?: Res }) {
  const shown = RESOURCES.filter((r) => cost[r]);
  if (shown.length === 0) return <span className="muted">0</span>;
  return (
    <span className="cost">
      {shown.map((r) => (
        <span key={r} className={have && (cost[r] ?? 0) > have[r] ? "short" : ""}>
          {cost[r]} {RES_ICON[r]}
        </span>
      ))}
    </span>
  );
}

type Panel = "recruit" | "hire" | "guild" | "market" | "effects";

/**
 * Town tab (Heroes IV town screen): the printed board as a panorama where each building column
 * lights up once built, a sheet for the chosen building with Build, and the Town actions below.
 */
export function TownTab({ state, player, act, error }: { state: AdventureState; player: Player; act: (a: AdventureAction) => void; error?: string | null }) {
  const { t } = useI18n();
  const c = t.cards;
  const w = t.shell.town;
  const town = getTown(player.faction);
  // Town Actions work during any player's Turn (p. 18).
  const myTurn = canUseTownActions(state, player.id);
  const canBuild = buildable(player);
  const built = player.town.buildings;
  const board = BOARD[player.faction] ?? DEFAULT_BOARD;
  const firstMissing = board.flat().find((s) => !built.includes(s) && canBuild.includes(s)) ?? board[0]![0]!;
  const [sel, setSel] = useState<BuildingSlot>(firstMissing);
  const [panel, setPanel] = useState<Panel>("recruit");

  const status = (slot: BuildingSlot) => {
    const b = town.buildings.find((x) => x.slot === slot)!;
    if (built.includes(slot)) return { cls: "built", chip: w.built, why: "" };
    const pre = PREREQUISITE[slot];
    if (pre && !built.includes(pre)) return { cls: "locked", chip: w.locked, why: w.needsFirst(c.buildings[pre]) };
    const missing = RESOURCES.filter((r) => (b.cost[r] ?? 0) > player.resources[r]);
    const missText = missing.map((r) => `${(b.cost[r] ?? 0) - player.resources[r]} ${RES_ICON[r]}`).join(" ");
    if (missing.length) return { cls: "short", chip: w.missing(missText), why: w.missingWhy(missText) };
    if (!myTurn) return { cls: "locked", chip: w.ready, why: w.notYourTurn };
    if (player.town.used.build) return { cls: "locked", chip: w.tokenUsed, why: w.tokenUsedWhy };
    if (!canBuild.includes(slot)) return { cls: "locked", chip: w.unavailable, why: w.unavailable };
    return { cls: "ready", chip: w.ready, why: "" };
  };

  const empty = assetImage(town.images?.empty ?? `towns-${player.faction}-empty.webp`);
  const full = assetImage(town.images?.full ?? `towns-${player.faction}-full.webp`);
  // The panorama box shows only PANO; the images are scaled and shifted so that region fills it.
  const imgStyle = { width: pct((IMG_W / PANO.w) * 100), left: pct((-PANO.x / PANO.w) * 100), top: pct((-PANO.y / PANO.h) * 100) };
  const clip = (k: number) => {
    const l = PANO.x + COL_W * k;
    const r = l + COL_W;
    return `inset(${pct((PANO.y / IMG_H) * 100)} ${pct(((IMG_W - r) / IMG_W) * 100)} ${pct(((IMG_H - PANO.y - PANO.h) / IMG_H) * 100)} ${pct((l / IMG_W) * 100)})`;
  };

  const b = town.buildings.find((x) => x.slot === sel)!;
  const st = status(sel);
  const unlocks = dwellingUnits(player.faction, sel);

  return (
    <main className="shell-page shell-town">
      <div className="town-main">
        {error && <p className="error">{error}</p>}
        <section className="panel town-pano" aria-label={c.townOf(player.name)}>
          <div className="pano">
            {empty && <img className="pano-img dim" src={empty} alt="" style={imgStyle} />}
            {full &&
              board.map((slots, k) =>
                slots.some((s) => built.includes(s)) ? <img key={k} className="pano-img" src={full} alt="" style={{ ...imgStyle, clipPath: clip(k) }} /> : null,
              )}
            {board.map((slots, k) => (
              <div key={k} className="pano-col" style={{ left: pct((k / 7) * 100), width: pct(100 / 7) }}>
                <div className="pano-foot">
                  {slots.map((slot) => {
                    const s = status(slot);
                    const bb = town.buildings.find((x) => x.slot === slot);
                    if (!bb) return null;
                    return (
                      <button key={slot} className={`pano-bld ${s.cls} ${sel === slot ? "sel" : ""}`} onClick={() => setSel(slot)} title={bb.name}>
                        <b>{bb.name}</b>
                        <span className={`chip ${s.cls}`}>{s.chip}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="panel town-actions">
          <div className="town-tabs">
            <span className="h">{w.actions}</span>
            {(
              [
                ["recruit", w.tabRecruit],
                ["hire", w.tabHire],
                ["guild", w.tabGuild],
                ...(player.trading ? ([["market", w.tabMarket]] as const) : []),
                ["effects", w.tabEffects],
              ] as const
            ).map(([k, label]) => (
              <button key={k} className={`btn small ${panel === k ? "on" : ""}`} onClick={() => setPanel(k)}>
                {label}
              </button>
            ))}
          </div>
          {panel === "recruit" && <RecruitPanel state={state} player={player} act={act} myTurn={myTurn} />}
          {panel === "hire" && <HirePanel state={state} player={player} act={act} myTurn={myTurn} />}
          {panel === "guild" && (
            <div className="town-panel">
              <p>{w.guildText(town.spellBookCost)}</p>
              <button
                className="btn primary"
                disabled={!myTurn || !canUseSpellBook(state, player) || player.resources.gold < town.spellBookCost}
                onClick={() => act({ type: "spell-book", player: player.id })}
              >
                {c.spellBook(town.spellBookCost)}
              </button>
              {(() => {
                const why = !built.includes("mage_guild")
                  ? w.guildNotBuilt
                  : player.town.mageGuildRound === state.round
                    ? w.guildThisRound
                    : player.town.used.spellBook
                      ? w.spellBookUsed
                      : !myTurn
                        ? w.notYourTurn
                        : player.resources.gold < town.spellBookCost
                          ? w.missingWhy(`${town.spellBookCost - player.resources.gold} ${RES_ICON.gold}`)
                          : "";
                return why && <p className="why">{why}</p>;
              })()}
            </div>
          )}
          {panel === "market" && <TradePanel player={player} act={act} />}
          {panel === "effects" && (
            <div className="town-panel effects">
              <p className="muted small">{w.effectsHint}</p>
              {town.buildings
                .filter((x) => built.includes(x.slot))
                .map((x) => (
                  <div key={x.slot} className="effect-row">
                    <b>{x.name}</b>
                    <CardText text={x.effect} className="small" />
                    {(x.slot === "special_1" || x.slot === "special_2") && <SpecialUse state={state} player={player} slot={x.slot} act={act} />}
                  </div>
                ))}
            </div>
          )}
        </section>
      </div>

      <aside className="panel town-sheet" aria-label={b.name}>
        <span className="lbl">{c.buildings[sel]}</span>
        <h2 className="h">{b.name}</h2>
        <div>
          <span className={`chip ${st.cls}`}>{st.chip}</span>
        </div>
        <CardText text={b.effect} />
        {unlocks.length > 0 && (
          <div className="building-units">
            {unlocks.map((u) => {
              const img = cardImage(u.id, "few");
              return (
                <figure key={u.id} title={u.name}>
                  {img && <img src={img} alt={u.name} loading="lazy" />}
                  <figcaption className="small">{unitName(u.id)}</figcaption>
                </figure>
              );
            })}
          </div>
        )}
        <div className="sheet-cost">
          <span className="lbl">{w.cost}</span>
          <Cost cost={b.cost} have={built.includes(sel) ? undefined : player.resources} />
          <p className="muted small">{PREREQUISITE[sel] ? w.needsFirst(c.buildings[PREREQUISITE[sel]!]) : w.noPrereq}</p>
        </div>
        <div className="grow" />
        <button className="btn primary big" disabled={st.cls !== "ready"} onClick={() => act({ type: "build", slot: sel, player: player.id })}>
          {built.includes(sel) ? w.alreadyBuilt : c.build}
        </button>
        {st.why && <p className="why center">{st.why}</p>}
        <p className="muted small center">{w.oneBuild}</p>
      </aside>
    </main>
  );
}

function RecruitPanel({ state, player, act, myTurn }: { state: AdventureState; player: Player; act: (a: AdventureAction) => void; myTurn: boolean }) {
  const { t } = useI18n();
  const w = t.shell.town;
  const [recruits, setRecruits] = useState<string[]>([]);
  const [reinforce, setReinforce] = useState<number[]>([]);
  void state;
  const list = recruitable(player);
  const reinf = player.army.map((_, i) => i).filter((i) => canReinforce(player, i));
  const cost = (id: string, v: string) => getVariant(id, v).cost ?? {};
  const total = sum([...recruits.map((id) => cost(id, "few")), ...reinforce.map((i) => cost(player.army[i]!.unitId, "pack"))]);
  const empty = recruits.length + reinforce.length === 0;
  const why = !myTurn
    ? w.notYourTurn
    : player.town.used.population
      ? w.populationUsed
      : !canAfford(player, total)
        ? w.missingWhy(
            RESOURCES.filter((r) => total[r] > player.resources[r])
              .map((r) => `${total[r] - player.resources[r]} ${RES_ICON[r]}`)
              .join(" "),
          )
        : "";
  const stats = (id: string, v: string) => {
    const u = getVariant(id, v);
    return w.stats(w.unitType(u.type), u.attack, u.defense, u.hp, u.initiative);
  };
  return (
    <div className="town-panel recruit-panel">
      <div className="recruit-list">
        <p className="muted small">{w.recruitHint}</p>
        {list.length + reinf.length === 0 && <p className="muted">{t.cards.nothingToRecruit}</p>}
        {list.map((id) => {
          const on = recruits.includes(id);
          return (
            <div key={id} className={`urow ${on ? "on" : ""}`}>
              {cardImage(id, "few") && <img src={cardImage(id, "few")!} alt="" />}
              <div className="grow">
                <b>{unitName(id)}</b>
                <div className="muted small">{stats(id, "few")}</div>
              </div>
              <button className="btn small" onClick={() => setRecruits(on ? recruits.filter((x) => x !== id) : [...recruits, id])}>
                {on ? "−" : "+"} {w.recruitFew} · <Cost cost={cost(id, "few")} />
              </button>
            </div>
          );
        })}
        {reinf.map((i) => {
          const u = player.army[i]!;
          const on = reinforce.includes(i);
          return (
            <div key={`r${i}`} className={`urow ${on ? "on" : ""}`}>
              {cardImage(u.unitId, "pack") && <img src={cardImage(u.unitId, "pack")!} alt="" />}
              <div className="grow">
                <b>{unitName(u.unitId)}</b>
                <div className="muted small">{w.reinforceHint}</div>
              </div>
              <button className="btn small" onClick={() => setReinforce(on ? reinforce.filter((x) => x !== i) : [...reinforce, i])}>
                {on ? "−" : "+"} {w.reinforcePack} · <Cost cost={cost(u.unitId, "pack")} />
              </button>
            </div>
          );
        })}
      </div>
      <div className="cart">
        <span className="lbl">{w.cart}</span>
        {empty && <p className="muted small">{w.cartEmpty}</p>}
        {recruits.map((id) => (
          <div key={id} className="small">
            {unitName(id)} · {w.recruitFew}
          </div>
        ))}
        {reinforce.map((i) => (
          <div key={`r${i}`} className="small">
            {unitName(player.army[i]!.unitId)} · {w.reinforcePack}
          </div>
        ))}
        <div className="grow" />
        <div className="cart-total">
          <span>{w.total}</span>
          <Cost cost={total} have={player.resources} />
        </div>
        <button
          className="btn primary"
          disabled={empty || !!why}
          onClick={() => {
            act({ type: "recruit", recruit: recruits, reinforce, player: player.id });
            setRecruits([]);
            setReinforce([]);
          }}
        >
          {t.cards.recruit}
        </button>
        {why && <p className="why">{why}</p>}
      </div>
    </div>
  );
}

function HirePanel({ state, player, act, myTurn }: { state: AdventureState; player: Player; act: (a: AdventureAction) => void; myTurn: boolean }) {
  const { t } = useI18n();
  const w = t.shell.town;
  const spots = hireSpots(state, player.id);
  const hasSecondary = state.heroes.some((h) => h.owner === player.id && h.kind === "secondary");
  const why = hasSecondary
    ? w.hasSecondary
    : !myTurn
      ? w.notYourTurn
      : player.town.used.population
        ? w.populationUsed
        : spots.length === 0
          ? w.noSpot
          : player.resources.gold < HIRE_COST
            ? w.missingWhy(`${HIRE_COST - player.resources.gold} ${RES_ICON.gold}`)
            : "";
  return (
    <div className="town-panel hire-panel">
      <div className="hire-slot">{w.secondaryHero}</div>
      <p className="grow">{w.hireText(HIRE_COST)}</p>
      <div className="buttons">
        {(spots.length ? spots : [null]).map((h, i) => (
          <button key={i} className="btn primary" disabled={!!why || !h} onClick={() => h && act({ type: "hire-hero", at: h, player: player.id })}>
            {t.cards.hire(HIRE_COST)}
            {spots.length > 1 ? ` #${i + 1}` : ""}
          </button>
        ))}
        {why && <p className="why">{why}</p>}
      </div>
    </div>
  );
}

/** The choices of a faction special building that its owner uses on their Turn (adventure/buildings.ts). */
function SpecialUse({ state, player, slot, act }: { state: AdventureState; player: Player; slot: "special_1" | "special_2"; act: (a: AdventureAction) => void }) {
  const { t } = useI18n();
  const c = t.cards;
  const use = SPECIAL_USES[`${player.faction}:${slot}`];
  const [handIndex, setHandIndex] = useState("");
  const [discard, setDiscard] = useState<number[]>([]);
  const [target, setTarget] = useState("");
  const [school, setSchool] = useState("fire");
  const [deck, setDeck] = useState("spell");
  const [hex, setHex] = useState("");
  if (!use) return null;
  const id = `${player.faction}:${slot}`;
  const options = Array.from({ length: use.options }, (_, i) => i).filter((i) => !use.combat?.includes(i));
  if (options.length === 0) return <p className="muted small">{c.specialInCombat}</p>;
  const myTurn = state.phase.type === "turn" && state.players[state.current]?.id === player.id;
  const needsHand = ["castle:special_2", "tower:special_1", "dungeon:special_2"].includes(id);
  const bases = Object.entries(state.marks)
    .filter(([, m]) => m.flag === player.id)
    .map(([k]) => k)
    .filter((k) => {
      const [q, r] = k.split(",").map(Number);
      const loc = fieldAt(state, { q: q!, r: r! })?.field.location;
      return loc === "town" || loc === "settlement" || loc === "random_town";
    });
  return (
    <div className="special-use">
      {needsHand && (
        <select value={handIndex} onChange={(e) => setHandIndex(e.target.value)}>
          <option value="">{c.chooseCard}</option>
          {player.hand.map((h, i) => (
            <option key={i} value={i}>
              {cardInfo(h).name}
            </option>
          ))}
        </select>
      )}
      {id === "necropolis:special_2" &&
        player.hand.map((h, i) => (
          <label key={i} className="chk">
            <input type="checkbox" checked={discard.includes(i)} onChange={() => setDiscard(discard.includes(i) ? discard.filter((x) => x !== i) : [...discard, i])} />
            {cardInfo(h).name}
          </label>
        ))}
      {id === "inferno:special_1" && (
        <>
          <select value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">{c.chooseOpponent}</option>
            {state.players
              .filter((p) => p.id !== player.id && !p.eliminated)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
          <select value={hex} onChange={(e) => setHex(e.target.value)}>
            <option value="">{c.chooseField}</option>
            {bases.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </>
      )}
      {id === "conflux:special_1" && (
        <select value={school} onChange={(e) => setSchool(e.target.value)}>
          {Object.entries(c.schools).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      )}
      {id === "cove:special_1" && (
        <select value={deck} onChange={(e) => setDeck(e.target.value)}>
          {(["ability", "artifact", "spell"] as const).map((d) => (
            <option key={d} value={d}>
              {c.decks[d] ?? d}
            </option>
          ))}
          {state.players.map((p) => (
            <option key={p.id} value={p.id}>
              {c.deckOf(p.name)}
            </option>
          ))}
        </select>
      )}
      <div className="buttons">
        {options.map((i) => (
          <button
            key={i}
            className="btn small"
            disabled={!myTurn}
            onClick={() =>
              act({
                type: "town-special",
                player: player.id,
                slot,
                option: i,
                handIndex: handIndex ? Number(handIndex) : undefined,
                discard,
                target: target || undefined,
                school: school as "fire",
                deck,
                hex: hex ? { q: Number(hex.split(",")[0]), r: Number(hex.split(",")[1]) } : undefined,
              })
            }
          >
            {id === "dungeon:special_1" ? c.tierNames[i] : use.options > 1 ? c.specialOption(i + 1) : c.specialUse}
          </button>
        ))}
      </div>
    </div>
  );
}
