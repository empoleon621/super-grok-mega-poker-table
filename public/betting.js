export const presets = [
  ['¼ pot', .25], ['½ pot', .5], ['¾ pot', .75], ['Pot', 1], ['1.5× pot', 1.5], ['2× pot', 2]
];

export function presetAmount(legal, streetContribution, pot, multiple) {
  const { callAmount, minRaiseTo, maxRaiseTo } = legal;
  const raiseTo = streetContribution + callAmount + Math.floor((pot + callAmount) * multiple);
  return Math.min(maxRaiseTo, Math.max(minRaiseTo, raiseTo));
}
