import { calculateBoardScore } from "./scoring.js";

export function isMovableRun(cards) {
  return cards.length > 0 && cards.every(
    (card, index) => card.faceUp && (
      index === 0 || (
        cards[index - 1].suit === card.suit &&
        cards[index - 1].value === card.value + 1
      )
    ),
  );
}

export function hasScoringMove(piles, scoredRevealIds, completedSequencePoints, level) {
  return getBestScoringMove(piles, scoredRevealIds, completedSequencePoints, level) !== null;
}

function simulateMoveScore(piles, source, cardIndex, target, scoredRevealIds, completedSequencePoints, level) {
  const simulated = piles.map((pile) => [...pile]);
  const moved = simulated[source].splice(cardIndex);
  const scoredIds = new Set(scoredRevealIds);
  const revealed = simulated[source].at(-1);
  if (revealed && !revealed.faceUp) {
    simulated[source][simulated[source].length - 1] = { ...revealed, faceUp: true };
    scoredIds.add(revealed.id);
  }
  simulated[target].push(...moved);
  return calculateBoardScore(simulated, scoredIds, completedSequencePoints, level).total;
}

export function getBestMoveTarget(piles, source, cardIndex, scoredRevealIds, completedSequencePoints, level) {
  const moving = piles[source]?.slice(cardIndex) ?? [];
  if (!isMovableRun(moving)) return null;

  let bestTarget = null;
  let bestScore = -Infinity;
  for (let target = 0; target < piles.length; target += 1) {
    if (source === target) continue;
    const targetPile = piles[target];
    if (targetPile.length && targetPile.at(-1).value !== moving[0].value + 1) continue;
    const score = simulateMoveScore(piles, source, cardIndex, target, scoredRevealIds, completedSequencePoints, level);
    if (score > bestScore) {
      bestTarget = target;
      bestScore = score;
    }
  }
  return bestTarget;
}

export function getBestScoringMove(piles, scoredRevealIds, completedSequencePoints, level) {
  const currentScore = calculateBoardScore(piles, scoredRevealIds, completedSequencePoints, level).total;
  let bestMove = null;
  let bestGain = 0;
  for (let source = 0; source < piles.length; source += 1) {
    for (let cardIndex = 0; cardIndex < piles[source].length; cardIndex += 1) {
      const moving = piles[source].slice(cardIndex);
      if (!isMovableRun(moving)) continue;
      for (let target = 0; target < piles.length; target += 1) {
        if (source === target) continue;
        const targetPile = piles[target];
        if (targetPile.length && targetPile.at(-1).value !== moving[0].value + 1) continue;
        const gain = simulateMoveScore(piles, source, cardIndex, target, scoredRevealIds, completedSequencePoints, level) - currentScore;
        if (gain > bestGain) {
          bestGain = gain;
          bestMove = { source, cardIndex, target, gain };
        }
      }
    }
  }
  return bestMove;
}

