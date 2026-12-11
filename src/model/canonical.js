// Canonical equivalence view of an action's outcome table.
//
// Two outcome writings are equivalent exactly when their normalized weights
// induce the same mathematical distribution over continuation identities
// (next state + immediate reward). Row order and splitting one identity into
// several original ordinals do not change the canonical plan:
//
//   - groups are ordered by the content key (next, reward), never by input order;
//   - each group keeps the original ordinals of its member rows in ordinal order;
//   - group probability is the sum of the normalized member probabilities;
//   - the flat sampling order is the canonical group order with member rows
//     inside each group, so a single uniform draw maps to the same canonical
//     branch for every equivalent writing while still selecting the original
//     ordinal with that row's own probability.

export function canonicalKey(next, reward) {
  const normalizedReward = Object.is(reward, -0) ? 0 : reward;
  // Reward stringification never contains '|', and the trailing separator is
  // the one appended here, so composite keys cannot collide.
  return `${next}|${String(normalizedReward)}`;
}

function compareGroups(a, b) {
  if (a.next < b.next) return -1;
  if (a.next > b.next) return 1;
  if (a.reward < b.reward) return -1;
  if (a.reward > b.reward) return 1;
  return 0;
}

export function canonicalPlan(outcomes) {
  const byNext = new Map();
  outcomes.forEach((event, ordinal) => {
    let byReward = byNext.get(event.next);
    if (!byReward) {
      byReward = new Map();
      byNext.set(event.next, byReward);
    }
    let group = byReward.get(event.reward);
    if (!group) {
      group = {
        key: canonicalKey(event.next, event.reward),
        next: event.next,
        reward: event.reward,
        probability: 0,
        members: [],
      };
      byReward.set(event.reward, group);
    }
    group.probability += event.probability;
    group.members.push({ ordinal, probability: event.probability });
  });

  const groups = [...byNext.values()]
    .flatMap((byReward) => [...byReward.values()])
    .sort(compareGroups)
    .map((group) => Object.freeze({
      key: group.key,
      next: group.next,
      reward: group.reward,
      probability: group.probability,
      ordinals: Object.freeze(group.members.map((member) => member.ordinal)),
      members: Object.freeze(group.members.map((member) => Object.freeze({ ...member }))),
    }));

  const flat = [];
  for (const group of groups) {
    for (const member of group.members) {
      flat.push(Object.freeze({ ordinal: member.ordinal, probability: member.probability, groupKey: group.key }));
    }
  }

  return Object.freeze({ groups: Object.freeze(groups), flat: Object.freeze(flat) });
}

// Content signature used by schedulers/tests to confirm two tables denote the
// same normalized continuation distribution.
export function canonicalSignature(outcomes) {
  return canonicalPlan(outcomes).groups.map((group) => `${group.key}@${group.probability.toPrecision(17)}`).join('|');
}
