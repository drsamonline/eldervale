/**
 * Which dialogue node a conversation should start on.
 *
 * This used to be inline in `Game.startDialogue`, where the rule "strip the q_
 * prefix" was easy to get wrong and impossible to test: a quest id of `q_toll`
 * looked up `turnin_q_toll` while every node is authored `turnin_toll`, so the
 * specific line was dead and givers without a generic node could not be talked
 * to at all. Pulled out here so the rule has one home and a test.
 */

export interface StartNodeInput {
  /** Quest id ready to be handed in, or null. */
  turnIn: string | null;
  /** Whether the giver has an offer available right now. */
  hasOffer: boolean;
  /** True when the giver's quests exist and every one is already completed. */
  allComplete: boolean;
  /** Does this NPC have that node? */
  hasNode: (nodeId: string) => boolean;
}

/** `q_toll` -> `turnin_toll`. Anything without the prefix is left alone. */
export function turnInNodeId(questId: string): string {
  return `turnin_${questId.replace(/^q_/, '')}`;
}

export function chooseStartNode(input: StartNodeInput): string {
  if (input.turnIn) {
    const specific = turnInNodeId(input.turnIn);
    return input.hasNode(specific) ? specific : 'turnin';
  }
  if (!input.hasOffer && input.allComplete) return 'done';
  return 'root';
}
