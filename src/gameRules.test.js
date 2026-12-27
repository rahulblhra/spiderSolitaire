import test from "node:test";
import assert from "node:assert/strict";
import { getBestMoveTarget, hasScoringMove } from "./gameRules.js";

const card = (rank, value, id, faceUp = true) => ({ rank, value, id, faceUp, suit: "spades" });
const blankPiles = () => Array.from({ length: 10 }, () => []);

test("a legal rearrangement alone is not a scoring move", () => {
  const piles = blankPiles();
  piles[0] = [{ ...card("8", 8, "eight"), suit: "hearts" }];
  piles[1] = [card("9", 9, "nine")];
  assert.equal(hasScoringMove(piles, new Set(), 0, 1), false);
});

test("a move that exposes an unscored face-down card is a scoring move", () => {
  const piles = blankPiles();
  piles[0] = [card("7", 7, "down", false), card("8", 8, "eight")];
  piles[1] = [card("9", 9, "nine")];
  assert.equal(hasScoringMove(piles, new Set(), 0, 1), true);
});

test("an already-scored reveal does not keep a run alive", () => {
  const piles = blankPiles();
  piles[0] = [card("7", 7, "down", false), card("8", 8, "eight")];
  piles[1] = [card("9", 9, "nine")];
  piles[0][1] = { ...piles[0][1], suit: "hearts" };
  assert.equal(hasScoringMove(piles, new Set(["down"]), 0, 1), false);
});

test("completing an unawarded King-to-Ace run is a scoring move", () => {
  const piles = blankPiles();
  piles[0] = [card("A", 1, "ace")];
  piles[1] = Array.from({ length: 12 }, (_, index) => {
    const value = 13 - index;
    const rank = value === 13 ? "K" : String(value);
    return card(rank, value, `run-${value}`);
  });
  assert.equal(hasScoringMove(piles, new Set(), 0, 1), true);
});

test("creating a partial same-suit run is a scoring move", () => {
  const piles = blankPiles();
  piles[0] = [card("4", 4, "four")];
  piles[1] = [card("5", 5, "five")];
  assert.equal(hasScoringMove(piles, new Set(["four", "five"]), 0, 1), true);
});

test("automatic click target chooses the destination that creates the highest sequence score", () => {
  const piles = blankPiles();
  piles[0] = [card("4", 4, "four")];
  piles[1] = [{ ...card("5", 5, "five-hearts"), suit: "hearts" }];
  piles[2] = [card("5", 5, "five-spades")];
  assert.equal(getBestMoveTarget(piles, 0, 0, new Set(["four", "five-hearts", "five-spades"]), 0, 1), 2);
});
