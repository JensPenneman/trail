import { defineError } from '@keelwerk/core';

export const moveNotOver = defineError('processing.move_not_over', {
  kind: 'conflict',
  message: 'This move is still under way: its mode can be set once it is over.',
});
