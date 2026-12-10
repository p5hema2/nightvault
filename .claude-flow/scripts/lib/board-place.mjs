// managed by the flow -- an update replaces this file
import { createHash } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';

export const boardLaneOf = (root) => {
  const slug = basename(root).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const mark = createHash('sha1').update(resolve(root)).digest('hex').slice(0, 6);
  return `board-${slug ? `${slug}-` : ''}${mark}`;
};

export const boardWorktreeOf = (root) => join(dirname(root), `${basename(root)}-board`);
