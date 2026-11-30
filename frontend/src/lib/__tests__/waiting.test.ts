import { waitingBody, waitingSubtitle } from "../waiting";

test("from the free plan the waiting wording offers Pro", () => {
  expect(waitingBody(20, "2026-12-01")).toBe(
    "You've used this month's 20 free saves, so Lately kept the link but hasn't made a card yet. It becomes one on Dec 1, or right away with Pro.",
  );
  expect(waitingSubtitle("2026-12-01", false)).toBe("They'll become cards on Dec 1, or now with Pro.");
});

test("on a paid plan it names the plan's limit and offers nothing: every plan has one (#60)", () => {
  expect(waitingBody(2000, "2026-12-01", true)).toBe(
    "You've used this month's 2,000 saves on your plan, so Lately kept the link but hasn't made a card yet. It becomes one on Dec 1.",
  );
  expect(waitingSubtitle("2026-12-01", true)).toBe("They'll become cards on Dec 1.");
});
