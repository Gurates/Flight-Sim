import { buildHeightGrid } from './terrain.js';

self.onmessage = (e) => {
  const { N, j0, j1 } = e.data;
  const grid = buildHeightGrid(N, undefined, j0, j1);
  self.postMessage({ j0, grid }, [grid.buffer]);
};
