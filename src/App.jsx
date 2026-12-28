import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { calculateBoardScore, calculateLevelScore, calculateSequencePoints, calculateTimePenalty } from "./scoring.js";
import { getBestMoveTarget, getBestScoringMove, hasScoringMove, isMovableRun } from "./gameRules.js";
import { deleteGameData, readGameData, writeGameData } from "./persistence.js";

const SUITS = [
  { name: "spades", symbol: "♠", color: "black" },
  { name: "hearts", symbol: "♥", color: "red" },
  { name: "clubs", symbol: "♣", color: "black" },
  { name: "diamonds", symbol: "♦", color: "red" },
];
const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const RANK_VALUES = Object.fromEntries(RANKS.map((rank, index) => [rank, index + 1]));
const CARD_ASSETS = import.meta.glob("../bridge3-PlainCourt-super2-old-wider-split-aspect-BackGoodall/2B.svg", {
  eager: true,
  query: "?url",
  import: "default",
});
const CARD_BACK = Object.values(CARD_ASSETS)[0];


function shuffle(cards) {
  const shuffled = [...cards];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
}

function createGame(suitCount) {
  const copiesPerSuit = 8 / suitCount;
  const deck = [];
  SUITS.slice(0, suitCount).forEach((suit) => {
    for (let copy = 0; copy < copiesPerSuit; copy += 1) {
      RANKS.forEach((rank) => {
        deck.push({
          id: `${suit.name}-${copy}-${rank}`,
          rank,
          value: RANK_VALUES[rank],
          suit: suit.name,
          symbol: suit.symbol,
          color: suit.color,
          faceUp: false,
        });
      });
    }
  });

  const cards = shuffle(deck);
  const piles = Array.from({ length: 10 }, (_, index) => {
    const pileSize = index < 4 ? 6 : 5;
    return cards.splice(0, pileSize).map((card, cardIndex) => ({
      ...card,
      faceUp: cardIndex === pileSize - 1,
    }));
  });

  return {
    piles,
    stock: cards,
    completed: 0,
    moves: 0,
    suitCount,
  };
}

function copyGame(game) {
  return {
    ...game,
    piles: game.piles.map((pile) => [...pile]),
    stock: [...game.stock],
  };
}

function clearCompletedRuns(game) {
  const removedRuns = [];
  game.piles = game.piles.map((pile) => {
    const lastCards = pile.slice(-13);
    if (
      lastCards.length === 13 &&
      lastCards[0].rank === "K" &&
      lastCards[12].rank === "A" &&
      lastCards.every((card, index) =>
        card.faceUp &&
        card.suit === lastCards[0].suit &&
        (index === 0 || lastCards[index - 1].value === card.value + 1),
      )
    ) {
      removedRuns.push(lastCards);
      return pile.slice(0, -13);
    }
    return pile;
  });
  game.completed += removedRuns.length;
  const revealedCards = game.piles.map(revealTopCard).filter(Boolean);
  return { removedRuns, revealedCards };
}

function revealTopCard(pile) {
  if (pile.length > 0 && !pile[pile.length - 1].faceUp) {
    pile[pile.length - 1] = { ...pile[pile.length - 1], faceUp: true };
    return pile[pile.length - 1];
  }
  return null;
}


function Card({ card, selected, illegalMove, hintedSource, hintedTarget, pileIndex, onPointerDown, onClick, stackIndex, pileLength, top }) {
  return (
    <button
      type="button"
      className={`card ${card.faceUp ? "card-face-up" : "card-face-down"} ${card.color || ""} ${illegalMove ? "card-illegal" : ""} ${selected ? "card-selected" : ""} ${hintedSource ? "hint-source" : ""} ${hintedTarget ? "hint-target" : ""}`}
      style={{
        top: `calc(${top}cqw)`,
        zIndex: stackIndex + 1,
      }}
      data-pile-index={pileIndex}
      data-card-id={card.id}
      onClick={onClick}
      onPointerDown={onPointerDown}
      aria-label={card.faceUp ? `${card.rank} of ${card.suit}` : "Face-down card"}
      disabled={!card.faceUp}
      tabIndex={card.faceUp ? 0 : -1}
    >
      {card.faceUp ? (
        <>
          <span className="card-rank">{card.rank}</span>
          <span className="card-suit-corner">{card.symbol}</span>
          <span className="card-large-suit" aria-hidden="true">{card.symbol}</span>
        </>
      ) : (
        <img className="card-art card-back-art" src={CARD_BACK} alt="" draggable="false" />
      )}
      {stackIndex === pileLength - 1 && <span className="sr-only">Top card</span>}
    </button>
  );
}

function App() {
  const [mobileLayout, setMobileLayout] = useState(() => window.matchMedia("(max-width: 700px)").matches);
  const [boardMetrics, setBoardMetrics] = useState({ height: 0, columnWidth: 0 });
  const [screen, setScreen] = useState("home");
  const [suitCount, setSuitCount] = useState(1);
  const [game, setGame] = useState(() => createGame(1));
  const [history, setHistory] = useState([]);
  const [selected, setSelected] = useState(null);
  const [message, setMessage] = useState("");
  const [hint, setHint] = useState(null);
  const [bestScore, setBestScore] = useState(0);
  const [savedRun, setSavedRun] = useState(null);
  const [storageReady, setStorageReady] = useState(false);
  const [scoring, setScoring] = useState({ level: 1, total: 0, sequences: 0, seconds: 0, totalSeconds: 0, totalMoves: 0, gameOver: false });
  const [sequenceFlights, setSequenceFlights] = useState([]);
  const [levelTransition, setLevelTransition] = useState(null);
  const [gameOverAnnouncement, setGameOverAnnouncement] = useState(false);
  const pendingLevelTransition = useRef(null);
  const pendingNextLevel = useRef(null);
  const pendingSequenceReveals = useRef([]);
  const gameOverTimeout = useRef(null);
  const revealedIds = useRef(new Set(game.piles.flat().filter((card) => card.faceUp).map((card) => card.id)));
  const scoredRevealIds = useRef(new Set());
  const awardedRuns = useRef(new Set());
  const gameOverProcessed = useRef(false);
  const dragRef = useRef(null);
  const suppressClick = useRef(false);
  const flightRef = useRef([]);
  const boardViewportRef = useRef(null);
  const elapsedMs = useRef(0);
  const activeSince = useRef(null);
  const pageActive = useRef(!document.hidden && document.hasFocus());
  const getElapsedSeconds = () => Math.floor((elapsedMs.current + (activeSince.current === null ? 0 : Date.now() - activeSince.current)) / 1000);
  const pauseClock = () => {
    if (activeSince.current === null) return;
    elapsedMs.current += Date.now() - activeSince.current;
    activeSince.current = null;
  };
  const resumeClock = () => {
    if (screen === "game" && !scoring.gameOver && pageActive.current && activeSince.current === null) activeSince.current = Date.now();
  };

  useEffect(() => {
    const syncPageActivity = () => {
      pageActive.current = !document.hidden && document.hasFocus();
      if (pageActive.current) resumeClock();
      else pauseClock();
    };
    document.addEventListener("visibilitychange", syncPageActivity);
    window.addEventListener("focus", syncPageActivity);
    window.addEventListener("blur", syncPageActivity);
    syncPageActivity();
    return () => {
      document.removeEventListener("visibilitychange", syncPageActivity);
      window.removeEventListener("focus", syncPageActivity);
      window.removeEventListener("blur", syncPageActivity);
    };
  }, [screen, scoring.gameOver]);

  useEffect(() => {
    if (screen === "game" && !scoring.gameOver) resumeClock();
    else pauseClock();
  }, [screen, scoring.gameOver]);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(max-width: 700px)");
    const updateLayout = () => setMobileLayout(mediaQuery.matches);
    mediaQuery.addEventListener("change", updateLayout);
    return () => mediaQuery.removeEventListener("change", updateLayout);
  }, []);

  useEffect(() => {
    if (!levelTransition) return undefined;
    const timeout = window.setTimeout(() => {
      setLevelTransition((current) => {
        if (!current) return null;
        return current.phase === "complete" ? { ...current, phase: "next" } : null;
      });
    }, levelTransition.phase === "complete" ? 1400 : 950);
    return () => window.clearTimeout(timeout);
  }, [levelTransition]);

  useEffect(() => {
    if (levelTransition?.phase !== "next" || !pendingNextLevel.current) return;
    const next = pendingNextLevel.current;
    pendingNextLevel.current = null;
    awardedRuns.current = new Set();
    scoredRevealIds.current = new Set();
    gameOverProcessed.current = false;
    elapsedMs.current = 0;
    activeSince.current = pageActive.current ? Date.now() : null;
    revealedIds.current = new Set(next.game.piles.flat().filter((card) => card.faceUp).map((card) => card.id));
    setGame(next.game);
    setHistory([]);
    setScoring(next.scoring);
    setMessage("New level started");
  }, [levelTransition]);

  useLayoutEffect(() => {
    const board = boardViewportRef.current;
    if (!board) return undefined;
    const updateMetrics = () => {
      const columnWidth = board.querySelector(".tableau-column")?.clientWidth || board.clientWidth / 10;
      const height = board.clientHeight;
      setBoardMetrics((previous) => previous.height === height && previous.columnWidth === columnWidth
        ? previous
        : { height, columnWidth });
    };
    updateMetrics();
    const observer = new ResizeObserver(updateMetrics);
    observer.observe(board);
    return () => observer.disconnect();
  }, [screen]);

  useEffect(() => {
    let active = true;
    Promise.all([
      readGameData("personalBest"),
      readGameData("activeRun"),
      readGameData("settings"),
    ]).then(([storedBest, storedRun, settings]) => {
      if (!active) return;
      setBestScore(Number(storedBest) || 0);
      setSavedRun(storedRun);
      if (settings?.suitCount) setSuitCount(settings.suitCount);
    }).catch(() => {
      if (active) setMessage("Browser storage is unavailable; this run may not resume later.");
    }).finally(() => {
      if (active) setStorageReady(true);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (screen !== "game" || scoring.gameOver) return undefined;
    const timer = window.setInterval(() => setScoring((current) => current.gameOver ? current : ({ ...current, seconds: getElapsedSeconds() })), 1000);
    return () => window.clearInterval(timer);
  }, [screen]);

  useEffect(() => {
    if (!storageReady || screen !== "game" || scoring.gameOver) return undefined;
    const snapshot = {
      game,
      history,
      scoring,
      suitCount,
      revealedIds: [...revealedIds.current],
      scoredRevealIds: [...scoredRevealIds.current],
      awardedRuns: [...awardedRuns.current],
    };
    const timeout = window.setTimeout(() => {
      writeGameData("activeRun", snapshot).then(() => setSavedRun(snapshot)).catch(() => {});
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [storageReady, screen, game, history, scoring, suitCount]);

  const rewardReveal = (card) => {
    if (!card || revealedIds.current.has(card.id)) return;
    revealedIds.current.add(card.id);
    scoredRevealIds.current.add(card.id);
  };

  const rewardRuns = (runs) => {
    const eligible = runs.filter((run) => {
      const key = run.map((card) => card.id).sort().join("|");
      if (awardedRuns.current.has(key)) return false;
      awardedRuns.current.add(key);
      return true;
    });
    if (!eligible.length) return 0;
    const points = eligible.reduce((sum, run) => sum + calculateSequencePoints(run, scoring.level), 0);
    setScoring((current) => ({ ...current, sequences: current.sequences + points }));
    return points;
  };

  const captureSequenceFlights = (runs, completedBefore, fallbackRect = null, landingRects = null) => runs.flatMap((run, runIndex) => {
    const targetNode = document.querySelector(`[data-sequence-slot="${completedBefore + runIndex}"]`);
    const targetRect = targetNode?.getBoundingClientRect();
    if (!targetRect) return [];
    return run.flatMap((card, cardIndex) => {
      const cardRect = document.querySelector(`[data-card-id="${card.id}"]`)?.getBoundingClientRect() || fallbackRect;
      if (!cardRect) return [];
      return [{
        id: `${card.id}-${completedBefore + runIndex}`,
        card,
        start: { left: cardRect.left, top: cardRect.top, width: cardRect.width, height: cardRect.height },
        landing: landingRects?.get(card.id) || null,
        target: { left: targetRect.left, top: targetRect.top, width: targetRect.width, height: targetRect.height },
        delay: runIndex * run.length * 18 + cardIndex * 18,
      }];
    });
  });

  const endGame = () => {
    if (gameOverProcessed.current) return;
    gameOverProcessed.current = true;
    const elapsed = getElapsedSeconds();
    const penalty = calculateTimePenalty(elapsed);
    const finalized = calculateLevelScore(
      calculateBoardScore(game.piles, scoredRevealIds.current, scoring.sequences, scoring.level).total,
      0,
      penalty,
    );
    const total = scoring.total + finalized;
    const newBest = total > bestScore;
    const finalTotalSeconds = scoring.totalSeconds + elapsed;
    setScoring({ ...scoring, total, gameOver: true, finalScore: total, previousBest: bestScore, newBest, penalty, finalTotalSeconds });
    if (newBest) {
      setBestScore(total);
      writeGameData("personalBest", total).catch(() => {});
    }
    writeGameData("lastResult", {
      score: total,
      levelsCompleted: scoring.level - 1,
      sequencesCompleted: (scoring.level - 1) * 8 + game.completed,
      moves: scoring.totalMoves,
      totalSeconds: finalTotalSeconds,
      newBest,
    }).catch(() => {});
    deleteGameData("activeRun").catch(() => {});
    setSavedRun(null);
    setGameOverAnnouncement(true);
    gameOverTimeout.current = window.setTimeout(() => {
      setGameOverAnnouncement(false);
      setScreen("gameover");
    }, 1000);
  };

  const finishTurn = (nextGame) => {
    const elapsed = getElapsedSeconds();
    setScoring((current) => ({ ...current, totalMoves: current.totalMoves + 1 }));
    if (nextGame.completed === 8) {
      flightRef.current = [];
      pendingLevelTransition.current = { phase: "complete", completedLevel: scoring.level, nextLevel: scoring.level + 1 };
      const penalty = calculateTimePenalty(elapsed);
      pauseClock();
      const nextLevelGame = createGame(suitCount);
      pendingNextLevel.current = { game: nextLevelGame, scoring: null };
      setScoring((current) => {
        const finalized = calculateLevelScore(calculateBoardScore(nextGame.piles, scoredRevealIds.current, current.sequences, current.level).total, 0, penalty);
        pendingNextLevel.current.scoring = {
          level: current.level + 1,
          total: current.total + finalized,
          sequences: 0,
          seconds: 0,
          totalSeconds: current.totalSeconds + elapsed,
          totalMoves: current.totalMoves,
          gameOver: false,
        };
        return { ...current, total: current.total + finalized, seconds: elapsed, totalSeconds: current.totalSeconds + elapsed };
      });
      setGame(nextGame);
      setHistory([]);
      setMessage(`Level complete · −${penalty} time`);
      return;
    }
    setGame(nextGame);
  };

  useEffect(() => {
    if (
      screen === "game" &&
      !scoring.gameOver &&
      !pendingLevelTransition.current &&
      game.completed < 8 &&
      game.stock.length < 10 &&
      !hasScoringMove(game.piles, scoredRevealIds.current, scoring.sequences, scoring.level)
    ) {
      endGame();
    }
  }, [game, scoring.gameOver, scoring.sequences, scoring.level, screen]);
  const newGame = (count = suitCount) => {
    window.clearTimeout(gameOverTimeout.current);
    gameOverTimeout.current = null;
    setLevelTransition(null);
    setGameOverAnnouncement(false);
    pendingLevelTransition.current = null;
    pendingNextLevel.current = null;
    pendingSequenceReveals.current = [];
    setSequenceFlights([]);
    setSuitCount(count);
    const freshGame = createGame(count);
    setGame(freshGame);
    setHistory([]);
    setSelected(null);
    setMessage("");
    setHint(null);
    setSavedRun(null);
    setScoring({ level: 1, total: 0, sequences: 0, seconds: 0, totalSeconds: 0, totalMoves: 0, gameOver: false });
    revealedIds.current = new Set(freshGame.piles.flat().filter((card) => card.faceUp).map((card) => card.id));
    scoredRevealIds.current = new Set();
    awardedRuns.current = new Set();
    gameOverProcessed.current = false;
    elapsedMs.current = 0;
    activeSince.current = pageActive.current ? Date.now() : null;
    setScreen("game");
  };

  const continueGame = () => {
    if (!savedRun) return;
    window.clearTimeout(gameOverTimeout.current);
    gameOverTimeout.current = null;
    setLevelTransition(null);
    setGameOverAnnouncement(false);
    pendingLevelTransition.current = null;
    pendingNextLevel.current = null;
    pendingSequenceReveals.current = [];
    setSequenceFlights([]);
    setGame(savedRun.game);
    setHistory(savedRun.history || []);
    setScoring(savedRun.scoring);
    setSuitCount(savedRun.suitCount || 1);
    revealedIds.current = new Set(savedRun.revealedIds || []);
    scoredRevealIds.current = new Set(savedRun.scoredRevealIds || []);
    awardedRuns.current = new Set(savedRun.awardedRuns || []);
    gameOverProcessed.current = false;
    elapsedMs.current = (savedRun.scoring.seconds || 0) * 1000;
    activeSince.current = pageActive.current ? Date.now() : null;
    setSelected(null);
    setHint(null);
    setMessage("");
    setScreen("game");
  };

  const openSettings = () => setScreen("settings");
  const backToMenu = () => {
    window.clearTimeout(gameOverTimeout.current);
    gameOverTimeout.current = null;
    if (screen === "game" && !scoring.gameOver) {
      const pendingNext = pendingNextLevel.current?.scoring ? pendingNextLevel.current : null;
      const cardsToReveal = pendingNext ? [] : pendingSequenceReveals.current;
      const revealIds = new Set(cardsToReveal.map((card) => card.id));
      const savedGame = copyGame(pendingNext?.game || game);
      savedGame.piles = savedGame.piles.map((pile) => pile.map((card) => revealIds.has(card.id) ? { ...card, faceUp: true } : card));
      const savedScoring = pendingNext?.scoring || { ...scoring, seconds: getElapsedSeconds() };
      const snapshot = {
        game: savedGame,
        history: pendingNext ? [] : history,
        scoring: savedScoring,
        suitCount,
        revealedIds: pendingNext
          ? savedGame.piles.flat().filter((card) => card.faceUp).map((card) => card.id)
          : [...new Set([...revealedIds.current, ...revealIds])],
        scoredRevealIds: pendingNext
          ? []
          : [...new Set([...scoredRevealIds.current, ...revealIds])],
        awardedRuns: pendingNext ? [] : [...awardedRuns.current],
      };
      setSavedRun(snapshot);
      writeGameData("activeRun", snapshot).catch(() => {});
    }
    setLevelTransition(null);
    setGameOverAnnouncement(false);
    pendingLevelTransition.current = null;
    pendingNextLevel.current = null;
    pendingSequenceReveals.current = [];
    setSequenceFlights([]);
    setHint(null);
    setSelected(null);
    setMessage("");
    setScreen("home");
  };

  const chooseSuitCount = (count) => {
    setSuitCount(count);
    writeGameData("settings", { suitCount: count }).catch(() => {});
  };

  const showHint = () => {
    if (sequenceFlights.length || pendingSequenceReveals.current.length) return;
    const move = getBestScoringMove(game.piles, scoredRevealIds.current, scoring.sequences, scoring.level);
    if (move) {
      setHint({ type: "move", ...move });
      setMessage(`Best scoring move: column ${move.source + 1} to column ${move.target + 1} · +${move.gain.toLocaleString()}`);
      return;
    }
    setHint({ type: "deal" });
    setMessage(game.stock.length >= 10 ? "Deal the next row from the stock." : "No score-producing move remains.");
  };

  const saveHistory = () => {
    setHistory((previous) => [...previous, copyGame(game)].slice(-100));
  };

  const moveCards = (sourcePileIndex, cardIndex, targetPileIndex) => {
    if (sourcePileIndex === targetPileIndex || scoring.gameOver || sequenceFlights.length || pendingSequenceReveals.current.length) return false;
    const sourcePile = game.piles[sourcePileIndex];
    const movingCards = sourcePile.slice(cardIndex);
    const targetPile = game.piles[targetPileIndex];
    if (!isMovableRun(movingCards)) return false;
    if (targetPile.length && targetPile.at(-1).value !== movingCards[0].value + 1) return false;

    flightRef.current = movingCards.flatMap((card) => {
      const node = document.querySelector(`[data-card-id="${card.id}"]`);
      if (!node) return [];
      const rect = node.getBoundingClientRect();
      return [{ id: card.id, left: rect.left, top: rect.top }];
    });
    setHint(null);

    const nextGame = copyGame(game);
    const nextSource = nextGame.piles[sourcePileIndex];
    const moved = nextSource.splice(cardIndex);
    nextGame.piles[targetPileIndex].push(...moved);
    const revealed = revealTopCard(nextSource);
    nextGame.moves += 1;
    const columnNode = document.querySelector(`.tableau-column[data-pile-index="${targetPileIndex}"]`);
    const columnRect = columnNode?.getBoundingClientRect();
    const landingRects = new Map();
    if (columnRect) {
      let offset = 0;
      const targetSteps = getPileSteps(nextGame.piles[targetPileIndex]);
      nextGame.piles[targetPileIndex].forEach((card, index) => {
        landingRects.set(card.id, {
          left: columnRect.left,
          top: columnRect.top + (offset * columnRect.width / 100),
          width: columnRect.width,
          height: columnRect.width * 1.4,
        });
        offset += targetSteps[index];
      });
    }
    const { removedRuns, revealedCards } = clearCompletedRuns(nextGame);
    const delayedReveals = removedRuns.length
      ? [...new Map([...revealedCards, ...(revealed ? [revealed] : [])].map((card) => [card.id, card])).values()]
      : [];
    if (delayedReveals.length) {
      const hiddenIds = new Set(delayedReveals.map((card) => card.id));
      nextGame.piles = nextGame.piles.map((pile) => pile.map((card) => hiddenIds.has(card.id) ? { ...card, faceUp: false } : card));
      pendingSequenceReveals.current.push(...delayedReveals);
    }
    setSequenceFlights(captureSequenceFlights(removedRuns, game.completed, null, landingRects));
    setMessage("");
    if (!removedRuns.length) rewardReveal(revealed);
    rewardRuns(removedRuns);
    saveHistory();
    finishTurn(nextGame);
    setSelected(null);
    return true;
  };

  const selectOrMove = (pileIndex, cardIndex) => {
    if (sequenceFlights.length || pendingSequenceReveals.current.length) return;
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    const pile = game.piles[pileIndex];
    if (!pile[cardIndex]?.faceUp || scoring.gameOver) return;

    if (selected) {
      if (selected.pileIndex === pileIndex && selected.cardIndex === cardIndex) {
        setSelected(null);
        return;
      }
      if (selected.pileIndex !== pileIndex && moveCards(selected.pileIndex, selected.cardIndex, pileIndex)) return;
      const candidate = pile.slice(cardIndex);
      if (isMovableRun(candidate)) {
        setSelected({ pileIndex, cardIndex });
        setMessage("That destination is unavailable. This run is selected instead.");
      } else {
        setMessage("Build down by rank. A same-suit run moves together.");
      }
      return;
    }

    const candidate = pile.slice(cardIndex);
    if (!isMovableRun(candidate)) {
      setMessage("Only a face-up same-suit run can move together. Try the card above the suit break.");
      return;
    }

    const bestTarget = getBestMoveTarget(
      game.piles,
      pileIndex,
      cardIndex,
      scoredRevealIds.current,
      scoring.sequences,
      scoring.level,
    );
    if (bestTarget !== null) {
      moveCards(pileIndex, cardIndex, bestTarget);
      return;
    }
    setSelected({ pileIndex, cardIndex });
    setMessage("No legal destination yet. Select a destination or drag this run.");
  };

  const startCardDrag = (event, pileIndex, cardIndex) => {
    if (scoring.gameOver || sequenceFlights.length || pendingSequenceReveals.current.length || !isMovableRun(game.piles[pileIndex].slice(cardIndex))) return;
    const movingCards = game.piles[pileIndex].slice(cardIndex);
    const nodes = movingCards.flatMap((card) => {
      const node = document.querySelector(`[data-card-id="${card.id}"]`);
      return node ? [{ node, originalTransform: node.style.transform, originalZIndex: node.style.zIndex }] : [];
    });
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}
    dragRef.current = {
      pileIndex,
      cardIndex,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      nodes,
      frame: null,
      dx: 0,
      dy: 0,
    };
  };

  useEffect(() => {
    const applyDragTransform = (drag) => {
      drag.nodes.forEach(({ node }, index) => {
        node.style.transform = `translate3d(${drag.dx}px, ${drag.dy}px, 0)`;
        node.style.zIndex = String(200 + index);
      });
    };
    const resetDragNodes = (drag) => {
      if (drag.frame !== null) window.cancelAnimationFrame(drag.frame);
      drag.nodes.forEach(({ node, originalTransform, originalZIndex }) => {
        node.classList.remove("card-dragging");
        node.style.transform = originalTransform;
        node.style.zIndex = originalZIndex;
      });
    };
    const onPointerMove = (event) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const dragThreshold = drag.pointerType === "touch" ? 14 : 8;
      if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > dragThreshold) {
        drag.moved = true;
        drag.nodes.forEach(({ node }) => node.classList.add("card-dragging"));
      }
      if (!drag.moved) return;
      drag.dx = event.clientX - drag.startX;
      drag.dy = event.clientY - drag.startY;
      if (drag.frame === null) {
        drag.frame = window.requestAnimationFrame(() => {
          drag.frame = null;
          applyDragTransform(drag);
        });
      }
    };

    const onPointerUp = (event) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      dragRef.current = null;
      if (!drag.moved) return;
      if (drag.frame !== null) window.cancelAnimationFrame(drag.frame);
      drag.frame = null;
      drag.dx = event.clientX - drag.startX;
      drag.dy = event.clientY - drag.startY;
      applyDragTransform(drag);

      const targetElement = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-pile-index]");
      const targetPileIndex = targetElement ? Number(targetElement.dataset.pileIndex) : -1;
      const moved = targetPileIndex >= 0 && moveCards(drag.pileIndex, drag.cardIndex, targetPileIndex);
      if (!moved) {
        resetDragNodes(drag);
        setMessage("That run can’t be placed there. Drop it onto a card one rank higher or an empty column.");
      }
      suppressClick.current = true;
      window.setTimeout(() => { suppressClick.current = false; }, 350);
    };

    const onPointerCancel = (event) => {
      const drag = dragRef.current;
      if (drag && drag.pointerId === event.pointerId) resetDragNodes(drag);
      dragRef.current = null;
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
    };
  }, [game, scoring, selected]);

  useLayoutEffect(() => {
    const flights = flightRef.current;
    if (!flights.length) return;
    flightRef.current = [];
    const frame = window.requestAnimationFrame(() => {
      for (const flight of flights) {
        const node = document.querySelector(`[data-card-id="${flight.id}"]`);
        if (!node?.animate) continue;
        const destination = node.getBoundingClientRect();
        node.animate(
          [
            { transform: `translate(${flight.left - destination.left}px, ${flight.top - destination.top}px)` },
            { transform: "translate(0, 0)" },
          ],
          { duration: 260, delay: flight.delay || 0, easing: "cubic-bezier(.2,.75,.25,1)" },
        );
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [game]);

  useLayoutEffect(() => {
    if (!sequenceFlights.length) return undefined;
    let cancelled = false;
    const frame = window.requestAnimationFrame(() => {
      const animations = sequenceFlights.flatMap((flight) => {
        const node = document.querySelector(`[data-sequence-flight="${flight.id}"]`);
        if (!node?.animate) return [];
        if (flight.landing) return [node.animate(
          [
            { transform: "translate(0, 0) scale(1, 1)", opacity: 1 },
            { transform: `translate(${flight.landing.left - flight.start.left}px, ${flight.landing.top - flight.start.top}px) scale(${flight.landing.width / flight.start.width}, ${flight.landing.height / flight.start.height})`, opacity: 1 },
          ],
          { duration: 260, easing: "cubic-bezier(.2,.75,.25,1)", fill: "forwards" },
        )];
        const dx = flight.target.left - flight.start.left;
        const dy = flight.target.top - flight.start.top;
        return [node.animate(
          [
            { transform: "translate(0, 0) scale(1, 1)", opacity: 1 },
            { transform: `translate(${dx}px, ${dy}px) scale(${flight.target.width / flight.start.width}, ${flight.target.height / flight.start.height})`, opacity: .65 },
          ],
          { duration: 460, delay: flight.delay, easing: "cubic-bezier(.2,.75,.25,1)", fill: "forwards" },
        )];
      });
      if (!animations.length) {
        setSequenceFlights([]);
        return;
      }
      Promise.all(animations.map((animation) => animation.finished.catch(() => undefined)))
        .then(() => {
          if (cancelled) return;
          const completionAnimations = sequenceFlights.flatMap((flight) => {
            const node = document.querySelector(`[data-sequence-flight="${flight.id}"]`);
            if (!flight.landing || !node?.animate) return [];
            return [node.animate(
              [
                {
                  transform: `translate(${flight.landing.left - flight.start.left}px, ${flight.landing.top - flight.start.top}px) scale(${flight.landing.width / flight.start.width}, ${flight.landing.height / flight.start.height})`,
                  opacity: 1,
                },
                {
                  transform: `translate(${flight.target.left - flight.start.left}px, ${flight.target.top - flight.start.top}px) scale(${flight.target.width / flight.start.width}, ${flight.target.height / flight.start.height})`,
                  opacity: .65,
                },
              ],
              { duration: 460, delay: flight.delay, easing: "cubic-bezier(.2,.75,.25,1)", fill: "forwards" },
            )];
          });
          if (!completionAnimations.length) {
            setSequenceFlights([]);
            return;
          }
          Promise.all(completionAnimations.map((animation) => animation.finished.catch(() => undefined)))
            .then(() => { if (!cancelled) setSequenceFlights([]); });
        });
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [sequenceFlights]);

  useEffect(() => {
    if (sequenceFlights.length || !pendingSequenceReveals.current.length) return;
    const cardsToReveal = pendingSequenceReveals.current.splice(0);
    const idsToReveal = new Set(cardsToReveal.map((card) => card.id));
    setGame((current) => {
      const next = copyGame(current);
      next.piles = next.piles.map((pile) => pile.map((card) => idsToReveal.has(card.id) ? { ...card, faceUp: true } : card));
      return next;
    });
    cardsToReveal.forEach(rewardReveal);
  }, [sequenceFlights]);

  useEffect(() => {
    if (sequenceFlights.length || !pendingLevelTransition.current) return;
    setLevelTransition(pendingLevelTransition.current);
    pendingLevelTransition.current = null;
  }, [sequenceFlights]);

  const moveToEmptyPile = (pileIndex) => {
    if (selected) moveCards(selected.pileIndex, selected.cardIndex, pileIndex);
  };
  const dealFromStock = () => {
    if (game.stock.length < 10 || sequenceFlights.length || pendingSequenceReveals.current.length) return;

    setHint(null);
    const nextGame = copyGame(game);
    const stockRect = document.querySelector(".stock-pile")?.getBoundingClientRect();
    const dealt = [];
    nextGame.piles = nextGame.piles.map((pile) => {
      const card = { ...nextGame.stock.pop(), faceUp: true };
      dealt.push(card);
      return [...pile, card];
    });
    flightRef.current = stockRect
      ? dealt.map((card, index) => ({ id: card.id, left: stockRect.left, top: stockRect.top, delay: index * 35 }))
      : [];
    nextGame.moves += 1;
    const { removedRuns, revealedCards } = clearCompletedRuns(nextGame);
    if (removedRuns.length && revealedCards.length) {
      const hiddenIds = new Set(revealedCards.map((card) => card.id));
      nextGame.piles = nextGame.piles.map((pile) => pile.map((card) => hiddenIds.has(card.id) ? { ...card, faceUp: false } : card));
      pendingSequenceReveals.current.push(...revealedCards);
    }
    setSequenceFlights(captureSequenceFlights(removedRuns, game.completed, stockRect));
    dealt.forEach(rewardReveal);
    rewardRuns(removedRuns);
    saveHistory();
    finishTurn(nextGame);
    setSelected(null);
  };

  const undo = () => {
    if (history.length === 0 || scoring.gameOver || sequenceFlights.length || pendingSequenceReveals.current.length) return;
    setGame(history[history.length - 1]);
    setHistory((previous) => previous.slice(0, -1));
    setSelected(null);
    setMessage("");
  };

  const remainingDeals = Math.floor(game.stock.length / 10);
  const visibleFinalScore = scoring.finalScore ?? scoring.total + calculateLevelScore(
    calculateBoardScore(game.piles, scoredRevealIds.current, scoring.sequences, scoring.level).total,
    0,
    calculateTimePenalty(getElapsedSeconds()),
  );
  const faceUpStepBase = mobileLayout ? 55 : 38;
  const faceDownStepBase = mobileLayout ? 22 : 19;
  const cardHeightPx = boardMetrics.columnWidth * 1.4;
  const availableOffsetPx = boardMetrics.height - 20 - cardHeightPx;
  const availableOffsetCqw = boardMetrics.columnWidth ? availableOffsetPx / boardMetrics.columnWidth * 100 : Infinity;
  const getPileSteps = (pile) => {
    const cardTypes = pile.map((card, index) => {
      if (!card.faceUp) return "down";
      return isMovableRun(pile.slice(index)) ? "playable" : "grey";
    });
    const fixedOffset = cardTypes.slice(0, -1).reduce((total, type) => total + (type === "playable" ? faceUpStepBase : type === "down" ? faceDownStepBase : 0), 0);
    const greyCount = cardTypes.slice(0, -1).filter((type) => type === "grey").length;
    const greyOffset = greyCount * faceUpStepBase;
    const fullOffset = fixedOffset + greyOffset;
    const compressionStart = availableOffsetCqw * 0.85;
    const compressionTarget = availableOffsetCqw * 0.89;
    const greyStep = greyCount > 0 && fullOffset > compressionStart
      ? Math.max(12, faceUpStepBase - (fullOffset - compressionTarget) / greyCount)
      : faceUpStepBase;
    return cardTypes.map((type) => type === "down" ? faceDownStepBase : type === "grey" ? greyStep : faceUpStepBase);
  };
  const pileSteps = game.piles.map(getPileSteps);

  if (screen === "home") {
    return (
      <main className="app-shell menu-shell">
        <header className="topbar"><a className="brand" href="#" onClick={(event) => event.preventDefault()}><span className="brand-mark">♠</span><span>solitaire<span className="brand-accent">club</span></span></a></header>
        <section className="menu-card">
          <p className="eyebrow">A LITTLE BREAK, WELL PLAYED</p>
          <h1>Spider Solitaire</h1>
          <p className="subtitle">Build a run. Find your next move.</p>
          <div className="best-score-card"><span>PERSONAL BEST</span><strong>{bestScore.toLocaleString()}</strong></div>
          {savedRun && <button className="menu-button menu-button-secondary" type="button" onClick={continueGame}>Continue level {savedRun.scoring.level} <span>· score {calculateBoardScore(savedRun.game.piles, new Set(savedRun.scoredRevealIds || []), savedRun.scoring.sequences, savedRun.scoring.level).total.toLocaleString()}</span></button>}
          <button className="menu-button menu-button-primary" type="button" onClick={() => newGame()}>Start new game</button>
          <button className="menu-button menu-button-secondary" type="button" onClick={openSettings}>Settings <span>· {suitCount} {suitCount === 1 ? "suit" : "suits"}</span></button>
          {!storageReady && <p className="menu-note">Loading saved game…</p>}
          {message && <p className="menu-note" role="status">{message}</p>}
        </section>
      </main>
    );
  }

  if (screen === "settings") {
    return (
      <main className="app-shell menu-shell">
        <header className="topbar"><a className="brand" href="#" onClick={(event) => event.preventDefault()}><span className="brand-mark">♠</span><span>solitaire<span className="brand-accent">club</span></span></a></header>
        <section className="menu-card settings-card">
          <p className="eyebrow">PREFERENCES</p>
          <h1>Settings</h1>
          <p className="subtitle">Choose how many suits to play with.</p>
          <div className="settings-options" aria-label="Choose number of suits">
            {[1, 2, 4].map((count) => <button type="button" key={count} className={suitCount === count ? "difficulty-active" : ""} aria-pressed={suitCount === count} onClick={() => chooseSuitCount(count)}>{count} {count === 1 ? "suit" : "suits"}</button>)}
          </div>
          <section className="how-to-play" aria-labelledby="how-to-play-title">
            <p className="eyebrow">QUICK GUIDE</p>
            <h2 id="how-to-play-title">How to play</h2>
            <div className="guide-grid">
              <article className="guide-item">
                <h3>Goal</h3>
                <p>Complete eight same-suit runs from King down to Ace. Each full run clears from the tableau.</p>
              </article>
              <article className="guide-item">
                <h3>Move cards</h3>
                <p>Build down one rank at a time. A same-suit descending run can move together; a single card can move onto any suit one rank higher. Empty columns accept any face-up card or movable run.</p>
              </article>
              <article className="guide-item">
                <h3>Deal from stock</h3>
                <p>Deal one face-up card to each of the ten columns. You need ten stock cards to deal, and you can deal even when a column is empty.</p>
              </article>
              <article className="guide-item">
                <h3>Score</h3>
                <p>Face-up cards score their rank value. A same-suit descending run of two or more scores the sum of its card values multiplied by the run length and current level. Once cards count as a run, their single-card points are removed.</p>
              </article>
              <article className="guide-item">
                <h3>Levels and time</h3>
                <p>Clear all eight runs to start the next level, which multiplies sequence points by the level number. Every ten seconds costs two points when the level is scored.</p>
              </article>
              <article className="guide-item">
                <h3>Hints and undo</h3>
                <p>Hint shows the move with the biggest score gain. If no scoring move is available, it points to the stock deal. Undo takes back your last move.</p>
              </article>
            </div>
          </section>
          <button className="menu-button menu-button-primary" type="button" onClick={backToMenu}>Back to menu</button>
        </section>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" onClick={(event) => event.preventDefault()} aria-label="Spider Solitaire home">
          <span className="brand-mark" aria-hidden="true">♠</span>
          <span>solitaire<span className="brand-accent">club</span></span>
        </a>
        <div className="topbar-note"><span className="live-dot" /> A little break, well played.</div>
      </header>

      <section className="game-wrap" aria-label="Spider Solitaire game">
        <div className="game-heading">
          <div>
            <p className="eyebrow">THE CLASSIC CARD GAME</p>
            <h1>Spider Solitaire</h1>
            <p className="subtitle">Clear the board, one sequence at a time.</p>
          </div>
        </div>

        <section className="game-panel">
          <div className="toolbar">
            <button className="home-button" type="button" onClick={backToMenu}><span aria-hidden="true">←</span> Home</button>
            <div className="stats">
              <div className="stat"><span className="stat-label">RUN SCORE</span><strong>{scoring.total.toLocaleString()}</strong></div>
              <span className="stat-divider" />
              <div className="stat"><span className="stat-label">LEVEL {scoring.level} · ×{scoring.level}</span><strong>{calculateBoardScore(game.piles, scoredRevealIds.current, scoring.sequences, scoring.level).total.toLocaleString()}</strong></div>
              <span className="stat-divider" />
              <div className="stat"><span className="stat-label">MOVES</span><strong>{game.moves}</strong></div>
              <span className="stat-divider" />
              <div className="stat"><span className="stat-label">TIME</span><strong>{Math.floor(scoring.seconds / 60)}:{String(scoring.seconds % 60).padStart(2, "0")}</strong></div>
              <span className="stat-divider" />
              <div className="stat"><span className="stat-label">COMPLETED</span><strong>{game.completed}<small> / 8</small></strong></div>
            </div>
            <div className="tableau-top">
              <div className="stock-area">
                <button
                  type="button"
                  className={`stock-pile ${game.stock.length === 0 ? "stock-empty" : ""} ${hint?.type === "deal" ? "hint-deal" : ""}`}
                  onClick={dealFromStock}
                  disabled={game.stock.length < 10 || scoring.gameOver || sequenceFlights.length > 0 || pendingSequenceReveals.current.length > 0}
                  aria-label={`Deal from stock, ${remainingDeals} deals remaining`}
                  title="Deal one card to each column"
                >
                  {Array.from({ length: Math.min(5, remainingDeals) }, (_, index) => (
                    <span className="stock-card" key={index} style={{ left: `${index * 4}px`, top: `${index * 2}px`, zIndex: index + 1 }}>
                      <img className="card-art card-back-art" src={CARD_BACK} alt="" draggable="false" />
                    </span>
                  ))}
                  {game.stock.length === 0 && <span className="stock-empty-mark">↻</span>}
                </button>
                <span className="stock-count">{remainingDeals ? `${remainingDeals} deals` : "No stock"}</span>
              </div>
              <div className="completed-area" aria-label={`${game.completed} completed sequences`}>
                <span className="completed-label">COMPLETED SEQUENCES</span>
                <div className="sequence-slots">
                  {Array.from({ length: 8 }, (_, index) => (
                    <span className={`sequence-slot ${index < game.completed ? "sequence-complete" : ""}`} data-sequence-slot={index} key={index}>
                      {index < game.completed ? <span>♠</span> : <span className="slot-suit">K<br />A</span>}
                    </span>
                  ))}
                </div>
              </div>
            </div>
            <div className="game-actions">
              <button className="hint-button" type="button" onClick={showHint} disabled={scoring.gameOver || sequenceFlights.length > 0 || pendingSequenceReveals.current.length > 0}>Hint</button>
              <button className="undo-button" type="button" onClick={undo} disabled={history.length === 0 || scoring.gameOver || sequenceFlights.length > 0 || pendingSequenceReveals.current.length > 0}>
                <span aria-hidden="true">↶</span> Undo
              </button>
            </div>
          </div>

          <div className="felt">
            <div className="board-scroll" ref={boardViewportRef} aria-label="Tableau">
              <div className="tableau">
                {game.piles.map((pile, pileIndex) => (
                  <div
                    className={`tableau-column ${pile.length === 0 ? "column-empty" : ""} ${hint?.type === "move" && hint.target === pileIndex ? "hint-column-target" : ""}`}
                    key={pileIndex}
                    data-pile-index={pileIndex}
                    style={{
                      minHeight: `calc(140cqw + ${pileSteps[pileIndex].slice(0, -1).reduce((height, step) => height + step, 0)}cqw)`,
                    }}
                    onClick={() => moveToEmptyPile(pileIndex)}
                    aria-label={`Column ${pileIndex + 1}`}
                  >
                    {pile.map((card, cardIndex) => {
                      const top = pileSteps[pileIndex].slice(0, cardIndex).reduce((height, step) => height + step, 0);
                      const canMoveFromHere = card.faceUp && isMovableRun(pile.slice(cardIndex));
                      return (
                        <Card
                          key={card.id}
                          card={card}
                          stackIndex={cardIndex}
                          pileLength={pile.length}
                          pileIndex={pileIndex}
                          top={top}
                          illegalMove={card.faceUp && !canMoveFromHere}
                          hintedSource={hint?.type === "move" && hint.source === pileIndex && cardIndex >= hint.cardIndex}
                          hintedTarget={hint?.type === "move" && hint.target === pileIndex && cardIndex === pile.length - 1}
                          onPointerDown={(event) => startCardDrag(event, pileIndex, cardIndex)}
                          selected={selected?.pileIndex === pileIndex && cardIndex >= selected.cardIndex}
                          onClick={(event) => {
                            event.stopPropagation();
                            selectOrMove(pileIndex, cardIndex);
                          }}
                        />
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
            {message && <div className="game-message" role="status">{message}</div>}
          </div>
          {sequenceFlights.length > 0 && (
            <div className="sequence-flight-layer" aria-hidden="true">
              {sequenceFlights.map((flight) => (
                <div
                  className={`sequence-flight-card ${flight.card.color}`}
                  data-sequence-flight={flight.id}
                  key={flight.id}
                  style={{ left: `${flight.start.left}px`, top: `${flight.start.top}px`, width: `${flight.start.width}px`, height: `${flight.start.height}px` }}
                >
                  <span className="card-rank">{flight.card.rank}</span>
                  <span className="card-suit-corner">{flight.card.symbol}</span>
                  <span className="card-large-suit">{flight.card.symbol}</span>
                </div>
              ))}
            </div>
          )}
          {levelTransition && (
            <div className={`level-transition level-transition-${levelTransition.phase}`} role="status" aria-live="polite">
              <div className="level-transition-card" key={levelTransition.phase}>
                <span className="level-transition-mark" aria-hidden="true">♠</span>
                <p className="eyebrow">{levelTransition.phase === "complete" ? "LEVEL COMPLETE" : "NEW LEVEL"}</p>
                <h2>{levelTransition.phase === "complete" ? `Level ${levelTransition.completedLevel} complete` : `Level ${levelTransition.nextLevel}`}</h2>
                <p>{levelTransition.phase === "complete" ? "All eight sequences cleared" : "New deal started. Good luck!"}</p>
                <div className="level-transition-progress"><span /></div>
              </div>
            </div>
          )}
          {screen === "gameover" && (
            <div className="gameover-overlay" role="dialog" aria-modal="true" aria-labelledby="gameover-title">
              <section className="menu-card result-card gameover-card">
                <p className="eyebrow">RUN COMPLETE</p>
                <h1 id="gameover-title">Game over</h1>
                <p className="subtitle">No score-increasing moves remain.</p>
                <div className="result-score"><span>YOUR SCORE</span><strong>{(scoring.finalScore ?? visibleFinalScore).toLocaleString()}</strong></div>
                <div className="result-stats"><span>Personal best<strong>{bestScore.toLocaleString()}</strong></span><span>Levels completed<strong>{scoring.level - 1}</strong></span><span>Sequences<strong>{(scoring.level - 1) * 8 + game.completed}</strong></span><span>Moves<strong>{scoring.totalMoves}</strong></span><span>Total time<strong>{Math.floor((scoring.finalTotalSeconds ?? scoring.totalSeconds) / 60)}:{String((scoring.finalTotalSeconds ?? scoring.totalSeconds) % 60).padStart(2, "0")}</strong></span></div>
                {scoring.newBest && <p className="new-best-label">New personal best</p>}
                <button className="menu-button menu-button-primary" type="button" onClick={backToMenu}>Back to menu</button>
                <button className="menu-button menu-button-secondary" type="button" onClick={() => newGame()}>Start new game</button>
              </section>
            </div>
          )}
          {gameOverAnnouncement && (
            <div className="gameover-announcement" role="status" aria-live="assertive">No legal moves remain</div>
          )}

        </section>
        <p className="page-footnote">Take your time. There’s always another move to find.</p>
      </section>
    </main>
  );
}

export default App;





















