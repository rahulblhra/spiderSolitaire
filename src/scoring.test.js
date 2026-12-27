import test from "node:test";
import assert from "node:assert/strict";
import {
  calculateLevelScore,
  calculateBoardScore,
  calculateRevealPoints,
  calculateSequencePoints,
  calculateTimePenalty,
} from "./scoring.js";

test("reveal points use card face value", () => {
  assert.equal(calculateRevealPoints({ value: 13 }), 13);
  assert.equal(calculateRevealPoints({ value: 1 }), 1);
});

const sequence = (values, suit = "spades") => values.map((value, index) => ({
  id: `${suit}-${value}-${index}`,
  value,
  suit,
  faceUp: true,
}));

test("sequence score is sum of card values times sequence length and level", () => {
  assert.equal(calculateSequencePoints(sequence([5, 4]), 1), 18);
  assert.equal(calculateSequencePoints(sequence([5, 4, 3]), 1), 36);
  assert.equal(calculateSequencePoints(sequence([5, 4, 3]), 2), 72);
});

test("King-to-Ace uses sequence length as the multiplier", () => {
  const kingToAce = Array.from({ length: 13 }, (_, index) => 13 - index);
  assert.equal(calculateSequencePoints(sequence(kingToAce), 1), 1183);
  assert.equal(calculateSequencePoints(sequence(kingToAce), 2), 2366);
});

test("a sequence replaces reveal points for its cards and recalculates when broken", () => {
  const fiveFourThree = sequence([5, 4, 3]);
  const grouped = calculateBoardScore([fiveFourThree], new Set(["spades-5-0", "spades-4-1", "spades-3-2"]), 0, 1);
  const split = calculateBoardScore([[fiveFourThree[0], fiveFourThree[1]], [fiveFourThree[2]]], new Set(["spades-5-0", "spades-4-1", "spades-3-2"]), 0, 1);
  assert.equal(grouped.total, 36);
  assert.equal(split.total, 21);
});

test("time penalty is two points per completed ten seconds", () => {
  assert.equal(calculateTimePenalty(60), 12);
  assert.equal(calculateTimePenalty(9), 0);
});

test("level score cannot become negative", () => {
  assert.equal(calculateLevelScore(1, 0, 12), 0);
});

