/**
 * E-10 difficulty curve. Every level past the first adds 7 % health, 5 % damage
 * and 4 % experience, tapering off past level 12 so the late game stays fair:
 *
 *   hp     = 1 + 0.07 * min(level - 1, 11)
 *   damage = 1 + 0.05 * min(level - 1, 11)
 *   xp     = 1 + 0.04 * (level - 1)
 */
export function difficultyAt(level: number): { hp: number; damage: number; xp: number } {
  const steps = Math.max(0, Math.min(11, level - 1));
  return {
    hp: 1 + 0.07 * steps,
    damage: 1 + 0.05 * steps,
    xp: 1 + 0.04 * Math.max(0, level - 1),
  };
}
