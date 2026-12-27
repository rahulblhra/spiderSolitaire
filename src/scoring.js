export const calculateRevealPoints = (card) => card.value;

export const calculateSequencePoints = (cards, level) =>
  cards.reduce((sum, card) => sum + card.value, 0) * cards.length * level;

export function calculateBoardScore(piles, scoredRevealIds, completedSequencePoints, level) {
  const sequenceCardIds = new Set();
  let activeSequencePoints = 0;

  for (const pile of piles) {
    let run = [];
    const finishRun = () => {
      if (run.length >= 2) {
        activeSequencePoints += calculateSequencePoints(run, level);
        run.forEach((card) => sequenceCardIds.add(card.id));
      }
      run = [];
    };

    for (const card of pile) {
      if (!card.faceUp) {
        finishRun();
      } else if (run.length && run.at(-1).suit === card.suit && run.at(-1).value === card.value + 1) {
        run.push(card);
      } else {
        finishRun();
        run = [card];
      }
    }
    finishRun();
  }

  let revealPoints = 0;
  for (const pile of piles) {
    for (const card of pile) {
      if (scoredRevealIds.has(card.id) && !sequenceCardIds.has(card.id)) revealPoints += card.value;
    }
  }

  return {
    revealPoints,
    activeSequencePoints,
    completedSequencePoints,
    total: revealPoints + activeSequencePoints + completedSequencePoints,
  };
}

export const calculateTimePenalty = (elapsedSeconds) => Math.floor(elapsedSeconds / 10) * 2;

export const calculateLevelScore = (revealPoints, sequencePoints, penalty) =>
  Math.max(0, revealPoints + sequencePoints - penalty);
