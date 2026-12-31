// The larger town, met now and then on a grand fjord. Metres from its
// centre, with the train on the negative z side, as in harbours.js. Three
// waterfronts step in and out around a paved square, two hills of houses
// rise behind them, and an outer quay shelters a basin on the right.
// Leave at least 75 m between two uses of the same model.

// Paint numbers for the boxes, as HOUSES in shaders.js reads them.
const PAVING = 16, LAMP = 15, STONE = 9, CRATE = 7, DARK = 6;

function lamp(timber, x, z, floor) {
  timber(x, z, 0.17, 0.17, floor - 0.3, floor + 4.2, DARK);
  timber(x, z, 0.50, 0.50, floor + 4.2, floor + 4.8, LAMP);
}

export const TOWN = {
  // Half the length and the depth to keep clear of land, and how far the
  // whole of it reaches along the track from its centre.
  clear: [168, 62], reach: 190,
  // Tree, x, z, terrace height, tree height.
  trees: [
    ['birch1', -121, -9, 3, 7], ['spruce2', -133, 6, 3, 10], ['pine1', -121, 32, 9.4, 8],
    ['spruce1', -104, 38, 16.6, 8], ['pine2', -98, 43, 16.6, 9], ['birch2', -90, 13, 9.4, 6],
    ['spruce3', -46, 55, 23, 8], ['pine1', -89, 50, 23, 7], ['birch1', -29, 43, 14, 7],
    ['spruce2', -12, 41, 14, 9], ['pine2', 19, 37, 7.4, 9], ['birch3', 16, -17, 3, 7],
    ['spruce1', 103, 25, 8.6, 8], ['spruce3', 48, 40, 14.6, 8], ['pine1', 88, 38, 14.6, 7],
    ['birch2', 97, -12, 3, 7], ['spruce2', 151, 5, 2.6, 9], ['pine1', 147, 8.5, 2.6, 7],
    // Break up the two long banks with trees between the streets.
    ['pine1', -114, -17, 3, 9], ['birch1', -99, -21, 3, 8], ['spruce1', -93, -11, 3, 7],
    ['spruce3', -82, -11, 3, 11], ['birch3', -77, -21, 3, 6], ['pine1', -63, -19, 3, 7],
    ['spruce2', 31, -10, 3, 9], ['birch1', 42, -11, 3, 7], ['pine1', 64, -13, 3, 10],
    ['pine2', -113, 4, 9.4, 8], ['spruce1', -92, 4, 9.4, 6], ['pine2', -70, 4, 9.4, 7],
    ['spruce1', -62, 27, 16.6, 8], ['birch2', -52, 40, 23, 6], ['pine1', -27, 23, 14, 6],
    ['birch2', 5, 27, 7.4, 10], ['spruce2', 16, 31, 7.4, 12], ['spruce3', 30, 21, 8.6, 7],
    ['spruce2', 77, 22, 14.6, 5], ['pine2', 97, 26, 14.6, 8], ['birch1', 128, -17, 7, 6],
  ],
  berths: [
    { name: 'sjark', x: -112, z: -45, size: 1.02, way: 1 },
    { name: 'trawler', x: -82, z: -46, size: 0.98, way: -1 },
    { name: 'ferry', x: -25, z: -53.5, size: 0.86, way: 1 },
    { name: 'sjark', x: 25, z: -43, size: 1.08, way: -1 },
    { name: 'trawler', x: 57, z: -44, size: 0.92, way: 1 },
    { name: 'sjark', x: 128, z: -53, size: 0.96, way: 1 },
  ],
  build({ rock, house, quay, timber }) {
    // The low shore, then the church hill on the left and the smaller
    // hill on the right. A saddle of gardens lies between them.
    rock(-20, 3, 121, 28, 3);
    rock(-13, 25, 46, 22, 7.4);
    rock(-93, 25, 35, 22, 9.4);
    rock(-34, 39, 34, 17, 14);
    rock(-87, 40, 27, 17, 16.6);
    rock(-66, 50, 25, 11, 23);
    rock(67, 26, 38, 22, 8.6);
    rock(69, 34, 29, 13, 14.6);
    rock(128, -13, 27, 24, 2.6);
    rock(130, -7, 18, 11, 7);
    // A skerry off the near end.
    rock(-153, -4, 6, 5, 1.5);

    // Dock warehouses, left to right.
    quay(-131, -58, -42, -90);
    house('seahouse', -124, -31.8, 1, 0, 0);
    house('fishloft', -111.5, -32.6, 1.03, 0, 0);
    house('netshed', -96.5, -33, 0.98, 0, 0);
    house('smokehouse', -82.5, -32.8, 1.05, 0, 0);
    house('wharf', -67.5, -32, 1, 0, 0);

    // The ferry landing. The square is left open to the merchants' row.
    timber(-24, -36.5, 62, 23, -0.6, 2.2, PAVING);
    timber(-24, -47.7, 62.4, 0.8, 1.9, 2.5, STONE);
    for (let x = -52; x <= 4; x += 8) timber(x, -47.2, 0.5, 0.5, 2.4, 3.1, DARK);
    for (const x of [-50, -34, -18, -2]) lamp(timber, x, -44.6, 2.2);
    house('greybarn', -45, -36, 0.92, 0, 2.2);
    timber(-13.5, -42.5, 2.4, 1.8, 2.2, 3.7, CRATE);
    timber(-12.6, -40, 1.8, 1.8, 2.2, 3.2, CRATE);
    house('merchant', -46, -15.8, 1.04, 0.03, 3);
    house('storehouse', -34, -17, 1.06, -0.03, 3);
    house('postoffice', -21, -16, 1.06, 0.04, 3);
    house('strandhouse', -7, -17, 1.04, -0.04, 3);
    house('bunkhouse', 5, -14.6, 1, 0.06, 3);

    // The fishermen's side, up to the mouth of the basin.
    quay(12, 76, -40, 40);
    house('fishloft', 18, -30.4, 0.97, 0, 0);
    house('rorbuer', 33, -30.2, 1, 0, 0);
    house('fisherhut', 47.5, -30.6, 1.04, 0, 0);
    house('saltstore', 59.5, -30, 1, 0, 0);
    house('boathouse', 70.5, -28.4, 0.96, 0, 0);
    house('longhouse', 82, -13, 1, -0.12, 3);

    // The outer quay and the houses on its knoll.
    quay(106, 152, -50, 130);
    house('smokehouse', 111.5, -40.6, 0.98, 0, 0);
    house('netshed', 125.5, -41, 1, 0, 0);
    house('seahouse', 141, -40.2, 1.02, 0, 0);
    house('strandhouse', 121, -9, 0.98, 0.14, 7);
    house('villa', 136, -8.6, 1, -0.10, 7);

    // The lower street, on the church hill.
    house('darkcabin', -130, -12.5, 0.92, 0.10, 3);
    house('villa', -117, 14, 1, 0.12, 9.4);
    house('redhouse', -102, 11.5, 1.03, 0.05, 9.4);
    house('school', -80.5, 11.5, 1, -0.05, 9.4);
    house('yellowhouse', -66, 13.8, 1, 0.07, 9.4);
    house('greenhouse', -47.3, 11, 1.02, -0.06, 7.4);
    house('bluecabin', -35.6, 12, 1.04, 0.05, 7.4);
    house('redbarn', -22.4, 13.4, 0.92, -0.05, 7.4);
    house('vicarage', -8.4, 12.6, 1, 0.08, 7.4);
    house('ochrehouse', 3.6, 14, 1, -0.10, 7.4);
    house('greybarn', 17.6, 13, 0.94, 0.08, 7.4);

    // The upper street and the church.
    house('pension', -99.5, 30.5, 1, 0.03, 16.6);
    house('whitehouse', -84, 29.4, 0.98, -0.04, 16.6);
    house('turfcabin', -70, 28.6, 1.02, 0.06, 16.6);
    house('darkcabin', -35, 32.5, 1, 0.05, 14);
    house('longhouse', -49.4, 29, 1.04, -0.05, 14);
    house('redhouse', -20, 31, 0.98, 0.07, 14);
    house('church', -66, 50, 1.46, 0.04, 23);

    // The right hill.
    house('storehouse', 35.8, 11.5, 1.05, 0.08, 8.6);
    house('merchant', 47.5, 11.2, 1, -0.05, 8.6);
    house('yellowhouse', 61.8, 11.4, 1.02, 0.03, 8.6);
    house('pension', 77, 10.8, 1, -0.04, 8.6);
    house('redbarn', 93.5, 14.4, 0.86, -0.05, 8.6);
    house('bluecabin', 51, 30, 1, 0.09, 14.6);
    house('greenhouse', 66, 30.5, 1.04, -0.06, 14.6);
    house('turfcabin', 86, 29, 0.96, -0.12, 14.6);

    for (const [x, z, floor] of [[-88, 4.4, 9.4], [-44, 4, 7.4], [-15, 4, 7.4], [-77, 24.4, 16.6], [-41, 23.4, 14],
      [69, 5, 8.6], [40, 5, 8.6], [94, -13, 3], [-54, 41, 23], [130, -16, 7]]) lamp(timber, x, z, floor);
  },
};
