import { test } from "node:test";
import assert from "node:assert/strict";
import { initialsFor } from "./initials.ts";

test("the host's monogram wins", () => {
  assert.equal(initialsFor(" s&n ", "Aisha & Farid"), "S&N");
});

test("initials come from the two names in the title", () => {
  assert.equal(initialsFor("", "Sofian & Nadiah"), "S&N");
  assert.equal(initialsFor(null, "aisha loves farid"), "A&F");
  assert.equal(initialsFor("", "Amir dan Siti"), "A&S");
  assert.equal(initialsFor("", "Mei and Jun"), "M&J");
});

test("other titles use first letters", () => {
  assert.equal(initialsFor("", "Company Dinner 2027"), "CD");
  assert.equal(initialsFor("", "Andrea"), "A");
  assert.equal(initialsFor("", "!!!"), "EA");
});
