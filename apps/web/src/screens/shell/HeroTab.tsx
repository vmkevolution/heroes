import { useState } from "react";
import { getHero as heroCard, getVariant } from "@heroes/data";
import { astroHandLimit, cardInfo, currentPlayer, UNIT_MAP_ABILITIES, handLimit, heroLevel, playerLevel, totalMp, type AdventureAction, type AdventureState, type Player } from "@heroes/engine";
import { useI18n } from "../../i18n.tsx";
import { assetImage, cardArt, cardImage, unitName } from "../../cards.ts";
import { HandPanel, ManualPanel, spellHexes } from "../CardsPanels.tsx";

const BACK = `${import.meta.env.BASE_URL}cards/adventure-back.webp`;

function Pile({ title, hint, cards, empty }: { title: string; hint: string; cards: string[]; empty: string }) {
  const [open, setOpen] = useState(false);
  const shown = open ? cards : cards.slice(-6);
  return (
    <div className="panel pile-panel">
      <div className="pile-head">
        <h3>{title}</h3>
        <span className="muted small">{hint}</span>
      </div>
      {cards.length === 0 ? (
        <p className="muted small">{empty}</p>
      ) : (
        <div className={`pile-cards ${open ? "open" : ""}`}>
          {shown.map((c, i) => {
            const art = cardArt(c);
            return art ? <img key={i} src={art} alt={cardInfo(c).name} title={cardInfo(c).name} /> : <span key={i}>{cardInfo(c).name}</span>;
          })}
        </div>
      )}
      {cards.length > 6 && (
        <button className="btn small ghost" onClick={() => setOpen(!open)}>
          {open ? "−" : `+${cards.length - 6}`}
        </button>
      )}
    </div>
  );
}

/** Hero sheet, the hand in large cards, and the Deck / Discard / Removed piles (Heroes IV hero screen). */
/** Spending the Positive Morale Token (p. 19). */
function MoraleUse({ player, act }: { player: Player; act: (a: AdventureAction) => void }) {
  const { t } = useI18n();
  const m = t.shell.moraleUse;
  const [sel, setSel] = useState<number[]>([]);
  if (player.moraleDiscard && player.morale < 1) return <p className="small warn">{m.pending}</p>;
  if (player.morale < 1) return null;
  return (
    <div className="panel morale-use">
      <h3>🙂 {m.title}</h3>
      {player.moraleDiscard && <p className="small warn">{m.pending}</p>}
      <button className="btn small" onClick={() => act({ type: "morale", player: player.id, use: "draw" })}>
        {m.draw}
      </button>
      <p className="small muted">{m.pick}</p>
      <div className="morale-pick">
        {player.hand.map((c, i) => (
          <label key={i} className="small">
            <input type="checkbox" checked={sel.includes(i)} onChange={() => setSel(sel.includes(i) ? sel.filter((x) => x !== i) : [...sel, i])} />{" "}
            {cardInfo(c).name}
          </label>
        ))}
      </div>
      <button
        className="btn small"
        disabled={sel.length === 0}
        onClick={() => {
          act({ type: "morale", player: player.id, use: "cycle", discard: sel });
          setSel([]);
        }}
      >
        {m.cycle}
      </button>
    </div>
  );
}

/** Map abilities of Neutral units in the army (Satyrs, Rogues, Nomads), once per Turn. */
function UnitMapUse({ state, player, act }: { state: AdventureState; player: Player; act: (a: AdventureAction) => void }) {
  const { t } = useI18n();
  const s = t.shell;
  const [deck, setDeck] = useState("spell");
  const [hex, setHex] = useState(0);
  if (state.phase.type !== "turn" || currentPlayer(state).id !== player.id) return null;
  const units = player.army.map((u, i) => ({ u, i })).filter(({ u }) => (UNIT_MAP_ABILITIES as readonly string[]).includes(u.unitId));
  if (units.length === 0) return null;
  const hexes = spellHexes(state, player, "logistics");
  return (
    <div className="unit-map">
      {units.map(({ u, i }) => (
        <div key={i} className="row small">
          <strong>{unitName(u.unitId)}</strong>
          {u.unitId === "rogues" && (
            <select value={deck} onChange={(e) => setDeck(e.target.value)}>
              {["ability", "artifact", "spell", player.id].map((d) => (
                <option key={d} value={d}>
                  {t.cards.decks[d] ?? s.ownDeck}
                </option>
              ))}
            </select>
          )}
          {u.unitId === "nomads" && (
            <select value={hex} onChange={(e) => setHex(Number(e.target.value))}>
              {hexes.map((h, k) => (
                <option key={k} value={k}>
                  {h.label}
                </option>
              ))}
            </select>
          )}
          <button
            className="btn small"
            disabled={u.unitId === "nomads" && hexes.length === 0}
            onClick={() => act({ type: "unit-map", player: player.id, armyIndex: i, deck: u.unitId === "rogues" ? deck : undefined, hex: u.unitId === "nomads" ? hexes[hex]?.hex : undefined })}
          >
            {s.unitMap[u.unitId as "satyrs"]}
          </button>
        </div>
      ))}
    </div>
  );
}

export function HeroTab({
  state,
  player,
  act,
  canAct,
  hidden,
  pick,
  error,
}: {
  state: AdventureState;
  player: Player;
  act: (a: AdventureAction) => void;
  canAct: boolean;
  hidden: boolean;
  pick: number | null;
  error: string | null;
}) {
  const { t } = useI18n();
  const s = t.shell;
  const a = t.adv;
  const card = heroCard(player.hero);
  const heroes = state.heroes.filter((h) => h.owner === player.id);
  const main = heroes.find((h) => h.kind === "main") ?? heroes[0];
  const level = playerLevel(state, player.id);
  // Cards played since this player's turn started.
  const lastTurn = state.log.map((e, i) => (e.type === "turn-start" && e.player === player.id ? i : -1)).reduce((m, i) => Math.max(m, i), -1);
  const played = state.log.slice(lastTurn + 1).flatMap((e) => (e.type === "play-card" && e.player === player.id ? [e.card] : []));
  return (
    <main className="shell-page shell-hero">
      <section className="panel hero-sheet">
        <img src={assetImage(card.image) ?? ""} alt={card.name} />
        <h2>{card.name}</h2>
        <p className="muted">
          {card.heroClass} · {a.faction(player.faction)}
        </p>
        <div className="hero-stats">
          <div>
            <span className="lbl">{a.level}</span>
            <b>{main ? heroLevel(state, main) : level}</b>
          </div>
          <div>
            <span className="lbl">{s.mp}</span>
            <b>{main ? totalMp(main) : 0}</b>
          </div>
          <div>
            <span className="lbl">{a.morale}</span>
            <b>{a.moraleValue(player.morale)}</b>
          </div>
          <div>
            <span className="lbl">{s.handLimit}</span>
            <b>{astroHandLimit(state, handLimit(level))}</b>
          </div>
        </div>
        {main && main.kind === "main" && <p className="small muted">{a.xp} : {main.experience}</p>}
        {canAct && <MoraleUse player={player} act={act} />}
        <h3>{s.army}</h3>
        <div className="hero-army">
          {player.army.map((u, i) => (
            <figure key={i} title={`${unitName(u.unitId)} (${getVariant(u.unitId, u.variant).label})`}>
              {cardImage(u.unitId, u.variant) && <img src={cardImage(u.unitId, u.variant)!} alt="" />}
              <figcaption>
                {unitName(u.unitId)} <em>{getVariant(u.unitId, u.variant).label}</em>
              </figcaption>
            </figure>
          ))}
        </div>
        {canAct && <UnitMapUse state={state} player={player} act={act} />}
        {player.permanent && (
          <p className="small">
            <span className="muted">{t.cards.permanent} :</span> <strong>{cardInfo(player.permanent).name}</strong>
          </p>
        )}
      </section>

      <section className="hero-cards">
        {error && <p className="error">{error}</p>}
        {hidden ? (
          <div className="panel hidden-hand">
            {player.hand.map((_, i) => (
              <img key={i} src={BACK} alt="" />
            ))}
            <p className="muted">{s.handHidden}</p>
          </div>
        ) : (
          <HandPanel
            key={`${pick}`}
            state={state}
            player={player}
            act={act}
            context={{ combat: null, side: null, unitNames: new Map() }}
            big
            initialSelected={pick !== null && pick < player.hand.length ? pick : null}
          />
        )}
        {canAct && <ManualPanel player={player} act={act} />}
      </section>

      <section className="hero-piles">
        <div className="panel pile-panel">
          <div className="pile-head">
            <h3>{s.deck}</h3>
            <span className="muted small">{s.deckHint}</span>
          </div>
          <div className="deck-stack">
            <img src={BACK} alt="" />
            <b>{player.deck.length}</b>
          </div>
        </div>
        <Pile title={s.discard} hint={s.discardHint} cards={player.discard} empty={s.emptyPile} />
        <Pile title={s.removedTitle} hint={s.removedHint} cards={player.removed ?? []} empty={s.emptyPile} />
        <Pile title={s.playedTitle} hint="" cards={played} empty={s.nothingPlayed} />
      </section>
    </main>
  );
}
