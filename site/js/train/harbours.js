import { TOWN } from './town.js';

// Small fishing ports seen across the mouth of a fjord. Metres from the
// island centre, with the train on the negative z side. Each waterfront
// has its own berths so that the boats turn and reflect with the quay.
export const HARBOURS = {
  sound: {
    // Tree, x, z, terrace height, tree height.
    trees: [
      ['pine1', -80, 5, 2.3, 7], ['spruce2', -77, 2.5, 2.3, 9], ['spruce1', -74, 1, 2.3, 5],
      ['spruce3', -55.5, 5.5, 6, 7.5], ['pine2', -39.5, 16.5, 6, 7.5], ['spruce1', -34, 12, 2.3, 12],
      ['pine1', -27, -4, 2.3, 8], ['spruce2', 9.5, 21, 8.5, 7.5], ['spruce3', 28.5, 21, 8.5, 3.5],
      ['spruce1', 44, 7, 2.6, 10], ['spruce3', 48, 5, 2.6, 6], ['birch1', 64.5, 2, 2.6, 7],
      ['pine1', 81, 17, 2.6, 6], ['spruce2', 82.5, 14, 2.6, 9],
    ],
    berths: [
      { name: 'sjark', x: -52, z: -29, size: 1.06, way: -1 },
      { name: 'trawler', x: 38, z: -23, size: 0.96, way: 1 },
      { name: 'sjark', x: 64, z: -21, size: 0.86, way: 1 },
    ],
    ridge({ house }, alternate) {
      if (alternate) {
        house('greenhouse', -67, 13, 1.12, -0.18, 6);
        house('darkcabin', -48, 13, 1, 0.17, 6);
        house('redbarn', 20, 23, 1, -0.12, 8.5);
        house('whitehouse', 38, 22, 0.96, 0.13, 8.5);
      } else {
        house('whitehouse', -64, 13, 1.08, 0.16, 6);
        house('ochrehouse', -48, 12, 0.96, -0.33, 6);
        house('strandhouse', 19, 22, 1.13, -0.23, 8.5);
        house('bunkhouse', 36, 23, 1.1, 0.26, 8.5);
      }
    },
    build({ rock, house, quay }) {
      // A channel between the cabins and the merchants' wharf.
      rock(-53, 6, 31, 15, 2.3);
      rock(-58, 13, 19, 8, 6);
      rock(-87, 0, 5, 4, 1.4);
      rock(46, 15, 38, 14, 2.6);
      rock(28, 22, 19, 8, 8.5);
      house('redhouse', -30, 4, 1, 0.18, 2.3);
      house('greybarn', -72, -5, 0.94, -0.12, 2.3);
      house('yellowhouse', 56, 14, 1.04, -0.14, 2.6);
      house('longhouse', 73, 12, 0.94, 0.35, 2.6);
      house('storehouse', 14, 7, 1.09, 0.2, 2.6);
      house('bluecabin', 34, 6, 0.97, 0.16, 2.6);
      quay(-76, -28, -26, -39);
      house('rorbuer', -66, -18, 1, 0, 0);
      house('netshed', -48, -18, 1, 0, 0);
      house('smokehouse', -33, -18, 1, 0, 0);
      house('boathouse', -23, -16, 0.91, 0, 0);
      quay(15, 75, -18, 16);
      house('wharf', 26.5, -8, 1.03, 0, 0);
      house('fishloft', 42, -9, 1, 0, 0);
      house('fisherhut', 53.5, -10, 1.03, 0, 0);
      house('sauna', 68, -8.8, 1.08, -0.09, 0);
    },
  },
  haven: {
    trees: [
      ['spruce1', -76.5, 17.5, 2.8, 8.5], ['pine2', -74.5, 20, 2.8, 11], ['pine1', -58, 9, 2.8, 6],
      ['spruce1', -39.5, 21.5, 7, 4.5], ['spruce2', -32.5, 8, 2.8, 7], ['pine1', -25.5, 32, 10, 8],
      ['spruce1', -2, 20, 7, 7.6], ['birch1', 3, 17, 2.8, 8], ['pine1', 27, 15, 2.8, 8.2],
      ['spruce2', 28, 5, 2.2, 10], ['spruce1', 28.5, 1, 2.2, 8], ['pine2', 45, -7, 2.2, 6],
      ['birch1', 64.5, -9, 2.2, 6], ['spruce2', 78.5, 10, 5.1, 9.3], ['spruce1', 79, 6, 5.1, 6],
    ],
    berths: [
      { name: 'trawler', x: -39, z: -18, size: 0.88, way: -1 },
      { name: 'sjark', x: -13, z: -16, size: 0.98, way: 1 },
      { name: 'sjark', x: 43, z: -33, size: 1.15, way: -1 },
    ],
    ridge({ house }, alternate) {
      if (alternate) {
        house('church', -13, 31, 0.88, -0.06, 10);
        house('bluecabin', -49, 25, 1.03, 0.17, 7);
        house('yellowhouse', -32, 23, 0.88, -0.09, 7);
      } else {
        house('yellowhouse', -12, 31, 1.04, 0.08, 10);
        house('whitehouse', -48, 25, 1.06, -0.17, 7);
        house('redhouse', -32, 24, 0.91, 0.1, 7);
      }
    },
    build({ rock, house, quay }) {
      // One long hillside, and a low point curling around the basin.
      rock(-24, 18, 56, 12, 2.8);
      rock(-28, 26, 31, 8, 7);
      rock(-12, 31, 14, 6, 10);
      rock(54, 3, 30, 16, 2.2);
      rock(69, 9, 13, 8, 5.1);
      rock(23, -5, 5, 6, 1.4);
      house('greenhouse', 15, 18, 1.08, -0.27, 2.8);
      house('storehouse', 18, 7, 0.93, 0.21, 2.8);
      house('longhouse', -68, 13, 1, 0.29, 2.8);
      house('darkcabin', -24, 11, 0.9, -0.25, 2.8);
      house('strandhouse', -7, 11, 0.98, -0.1, 2.8);
      house('redbarn', 39, 7, 0.9, -0.12, 2.2);
      house('bunkhouse', 69, 9, 1.08, 0.16, 5.1);
      house('ochrehouse', 55, -6, 0.96, -0.17, 2.2);
      quay(-56, 21, -13, 6);
      house('boathouse', -62, -3, 1.02, 0, 0);
      house('wharf', -44, -4, 1, 0, 0);
      house('netshed', -24, -4.7, 1.05, 0, 0);
      house('rorbuer', -5, -4, 1.05, 0, 0);
      house('fishloft', 13, -3.4, 1, 0, 0);
      quay(29, 78, -30, 30);
      house('fisherhut', 36, -22, 1.03, 0, 0);
      house('smokehouse', 47, -22, 1, 0, 0);
      house('sauna', 84, -29, 1.1, 0.06, 0);
      rock(73, -17, 8, 6, 1.9);
      house('greybarn', 73, -17, 0.98, -0.12, 1.9);
    },
  },
};

// Every settlement on an island of its own, by the name of its mesh.
export const PORTS = { ...HARBOURS, town: TOWN };
