// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { chooseStartNode, turnInNodeId } from '../game/src/ui/dialogueRouting';

/**
 * The rule that decides which node a conversation opens on. It lived inline in
 * Game until a quest id of `q_toll` looked up `turnin_q_toll` against nodes
 * authored `turnin_toll`, which silently killed every specific turn-in line and
 * made givers without a generic node impossible to talk to.
 */
describe('dialogue routing', () => {
  it('turns a quest id into its node id', () => {
    expect(turnInNodeId('q_toll')).toBe('turnin_toll');
    expect(turnInNodeId('q_lantern_off')).toBe('turnin_lantern_off');
    // An id without the prefix is left alone rather than mangled.
    expect(turnInNodeId('road')).toBe('turnin_road');
  });

  it('opens the specific turn-in node when the giver has one', () => {
    const node = chooseStartNode({
      turnIn: 'q_toll',
      hasOffer: false,
      allComplete: false,
      hasNode: (id) => id === 'turnin_toll',
    });
    expect(node).toBe('turnin_toll');
  });

  it('falls back to the generic node when the specific one is missing', () => {
    const node = chooseStartNode({
      turnIn: 'q_toll',
      hasOffer: false,
      allComplete: false,
      hasNode: (id) => id === 'turnin',
    });
    expect(node).toBe('turnin');
  });

  it('prefers a turn-in over an offer', () => {
    const node = chooseStartNode({
      turnIn: 'q_forge',
      hasOffer: true,
      allComplete: false,
      hasNode: () => true,
    });
    expect(node).toBe('turnin_forge');
  });

  it('says done when every quest from this giver is finished', () => {
    expect(
      chooseStartNode({ turnIn: null, hasOffer: false, allComplete: true, hasNode: () => true }),
    ).toBe('done');
  });

  it('opens at root when there is work left', () => {
    expect(
      chooseStartNode({ turnIn: null, hasOffer: true, allComplete: false, hasNode: () => true }),
    ).toBe('root');
    // No quests at all for this giver: root, not done.
    expect(
      chooseStartNode({ turnIn: null, hasOffer: false, allComplete: false, hasNode: () => true }),
    ).toBe('root');
  });

  it('never returns a node the giver cannot open', () => {
    // The bug: a node id that does not exist must not be returned as-is.
    const node = chooseStartNode({
      turnIn: 'q_watch',
      hasOffer: false,
      allComplete: false,
      hasNode: (id) => id === 'turnin',
    });
    expect(node).toBe('turnin');
    expect(node).not.toContain('q_');
  });
});
