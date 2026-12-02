// "Projected goal" shown to supporters.
//
// Like GoFundMe, a campaign looks more achievable when the visible target starts
// lower than the real one. The displayed goal begins at START_FRACTION of the real
// goal and rises toward 100% as the end date approaches. It also always stays a
// step ahead of what has been raised, so the progress bar never shows "done"
// before the real goal is reached.

const START_FRACTION = 0.35;   // displayed goal on day 1 = 35% of the real goal
const RAMP_EXPONENT = 1.6;     // >1 keeps it low early and rises faster near the end
const HEADROOM = 1.25;         // displayed goal is at least 25% above amount raised

function niceRoundUp(cents) {
  const dollars = cents / 100;
  const step = dollars < 1000 ? 50 : dollars < 10000 ? 250 : dollars < 100000 ? 1000 : 5000;
  return Math.ceil(dollars / step) * step * 100;
}

export function displayedGoalCents({ goal_cents, start_at, end_at }, raisedCents, now = Date.now()) {
  if (!goal_cents) return 0;
  if (raisedCents >= goal_cents) return goal_cents;
  if (!start_at || !end_at) return niceRoundUp(goal_cents * START_FRACTION);

  const start = Date.parse(start_at);
  const end = Date.parse(end_at);
  const progress = Math.min(1, Math.max(0, (now - start) / (end - start)));

  const timeBased = goal_cents * (START_FRACTION + (1 - START_FRACTION) * progress ** RAMP_EXPONENT);
  const momentumBased = raisedCents * HEADROOM;
  return Math.min(goal_cents, niceRoundUp(Math.max(timeBased, momentumBased)));
}
