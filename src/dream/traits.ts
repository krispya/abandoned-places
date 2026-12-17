import { trait } from 'koota';

/**
 * The place's sleep. breath scales its light, slowly, around 1. wake goes from 0 to 1 as the
 * player comes to. depth is how far into the dream the player has walked, from 0 to 1.
 * Forgetting follows room thresholds. The slower trace remembers the previous room.
 */
export const Dream = trait({ breath: 1, wake: 0, depth: 0, forgetting: 0, trace: 0 });
