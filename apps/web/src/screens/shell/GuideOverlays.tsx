import { useState } from "react";
import { astrologers, getHero as heroCard, type Resource } from "@heroes/data";
import { AUTOMATED_ASTROLOGERS, type AdventureState, type Player } from "@heroes/engine";
import { useI18n } from "../../i18n.tsx";
import { assetImage } from "../../cards.ts";
import { RES_ICON } from "../CardsPanels.tsx";

const RESOURCES: Resource[] = ["gold", "buildingMaterials", "valuables"];

/** Log events of the current Round, from its round-start event on. */
function roundEvents(state: AdventureState) {
  let start = -1;
  state.log.forEach((e, i) => {
    if (e.type === "round-start") start = i;
  });
  return { start, events: start < 0 ? [] : state.log.slice(start) };
}

/** Start of Round screen: the four steps of a Round, the Astrologers, everyone's income and the turn order (p. 16). */
export function RoundStart({
  state,
  playerColor,
  onClose,
}: {
  state: AdventureState;
  playerColor: (id: string | null) => string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const s = t.shell.guide;
  const a = t.adv;
  const { events } = roundEvents(state);
  const first = events[0];
  const resourceRound = first?.type === "round-start" && first.resourceRound;
  const astro = state.astrologers.current ? astrologers.find((c) => c.id === state.astrologers.current) : null;
  const income = new Map<string, Partial<Record<Resource, number>>>();
  for (const e of events) if (e.type === "income") income.set(e.player, e.gained);
  const order = state.players.map((_, i) => state.players[(state.current + i) % state.players.length]!).filter((p) => !p.eliminated);
  return (
    <div className="shell-modal guide-modal">
      <div className="shell-modal-box round-start">
        <div className="lbl">{s.newRound}</div>
        <h2 className="h">{t.shell.roundOf(state.round, state.maxRounds)}</h2>
        <p className="muted">{resourceRound ? s.resourceRoundText : s.normalRoundText}</p>
        <ol className="round-steps">
          <li>{s.stepAstro}</li>
          <li>{s.stepIncome}</li>
          <li className="on">{s.stepTurns}</li>
          <li>{s.stepEnd}</li>
        </ol>
        <div className="round-grid">
          <section className="panel">
            <span className="lbl">{a.astrologers}</span>
            {astro ? (
              <div className="astro-card">
                <div>
                  <b>{astro.name}</b>
                  <p lang="en" className="small">
                    {astro.effect}
                  </p>
                  <p className="muted small">{AUTOMATED_ASTROLOGERS.has(astro.id) ? a.automated : a.manual}</p>
                </div>
              </div>
            ) : (
              <p className="muted small">{s.noAstro}</p>
            )}
          </section>
          <section className="panel">
            <span className="lbl">{s.incomeTitle}</span>
            {income.size === 0 ? (
              <p className="muted small">{resourceRound ? s.noIncomeYet : s.noIncome}</p>
            ) : (
              <table className="income">
                <tbody>
                  {state.players
                    .filter((p) => income.has(p.id))
                    .map((p) => (
                      <tr key={p.id}>
                        <td>
                          <i style={{ background: playerColor(p.id) }} /> {p.name}
                        </td>
                        {RESOURCES.map((r) => (
                          <td key={r}>
                            +{income.get(p.id)![r] ?? 0} {RES_ICON[r]}
                          </td>
                        ))}
                      </tr>
                    ))}
                </tbody>
              </table>
            )}
            <p className="muted small">{s.incomeHint}</p>
          </section>
        </div>
        <section className="panel">
          <span className="lbl">{s.orderTitle}</span>
          <ol className="turn-order">
            {order.map((p) => (
              <li key={p.id}>
                <i style={{ background: playerColor(p.id) }} /> {p.name} <span className="muted">· {heroCard(p.hero).name}</span>
              </li>
            ))}
          </ol>
        </section>
        <button className="btn primary big" onClick={onClose} autoFocus>
          {s.startRound}
        </button>
      </div>
    </div>
  );
}

/** Hotseat curtain between two players' Turns: hides the hand until the next player is alone at the screen. */
export function Handover({ state, player, color, onReady }: { state: AdventureState; player: Player; color: string; onReady: () => void }) {
  const { t } = useI18n();
  const s = t.shell.guide;
  const portrait = assetImage(heroCard(player.hero).image);
  return (
    <div className="handover">
      <div className="handover-box" style={{ borderColor: color }}>
        {portrait && (
          <div className="bb-portrait big">
            <img src={portrait} alt="" />
          </div>
        )}
        <span className="lbl">{s.hotseat(state.round)}</span>
        <h2 className="h">{s.yourTurn(player.name)}</h2>
        <p>{s.lookAway}</p>
        <ol className="handover-steps">
          <li>{s.turnStep1}</li>
          <li>{s.turnStep2}</li>
          <li>{s.turnStep3}</li>
        </ol>
        <button className="btn primary big" onClick={onReady} autoFocus>
          {s.ready}
        </button>
        <p className="muted small">{s.onlineNote}</p>
      </div>
    </div>
  );
}

const GUIDE_KEY = "heroes-guide-done";

/** First-turn coach: three short tips on the map, dismissed for good once read. */
export function FirstTurnGuide() {
  const { t } = useI18n();
  const s = t.shell.guide;
  const [step, setStep] = useState(() => {
    try {
      return localStorage.getItem(GUIDE_KEY) ? -1 : 0;
    } catch {
      return 0;
    }
  });
  if (step < 0) return null;
  const tips = [s.tipMove, s.tipTown, s.tipCards, s.tipEnd];
  const close = () => {
    try {
      localStorage.setItem(GUIDE_KEY, "1");
    } catch {
      // private mode: the guide comes back next time
    }
    setStep(-1);
  };
  return (
    <div className="guide-tip panel" role="dialog" aria-label={s.guideTitle}>
      <div className="guide-head">
        <span className="lbl">
          {s.guideTitle} · {step + 1}/{tips.length}
        </span>
        <button className="btn small ghost" onClick={close} aria-label={t.shell.close}>
          ✕
        </button>
      </div>
      <p>{tips[step]}</p>
      <div className="guide-foot">
        {step > 0 && (
          <button className="btn small" onClick={() => setStep(step - 1)}>
            {s.prev}
          </button>
        )}
        {step < tips.length - 1 ? (
          <button className="btn small primary" onClick={() => setStep(step + 1)}>
            {s.next}
          </button>
        ) : (
          <button className="btn small primary" onClick={close}>
            {s.gotIt}
          </button>
        )}
      </div>
    </div>
  );
}
