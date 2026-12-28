// The setup script and the server must mean the same things in Stripe. The script cannot import src/stripe.ts, because
// that file needs the Worker, so the two are compared here.
import { expect, it } from "vitest";
import script from "../../scripts/stripe-setup.mjs?raw";
import { EVENT_TYPES } from "../../src/stripe";

it("the script asks Stripe for exactly the events that the server handles", () => {
  const events = JSON.parse(/const EVENTS = (\[.*\]);/.exec(script)![1]);
  expect(events).toEqual([...EVENT_TYPES]);
});
