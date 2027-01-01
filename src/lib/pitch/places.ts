import type { MapPoint } from './model'

/**
 * Places a globe's marker or camera stop can be put on by name (after 43),
 * so nobody has to look up a longitude: Italy's cities, Europe's, the world's
 * capitals and largest cities, and a few landmarks. Offline on purpose — a
 * deck works without the network, and so does its editor; there is no
 * geocoding service behind this. Names are Italian and English where they
 * differ, separated by `|`; coordinates are longitude, latitude in degrees.
 */

/** `area`: a region or a lake, found by name but never what a dropped marker is called */
type Row = [names: string, lon: number, lat: number, area?: true]

const ROWS: Row[] = [
  // Italia
  ['Corno alle Scale', 10.8301904, 44.1195401],
  ['Vidiciatico', 10.8738828, 44.1705692],
  ['Porretta Terme', 10.9781072, 44.1559659],
  ['Roma|Rome', 12.4964, 41.9028],
  ['Milano|Milan', 9.19, 45.4642],
  ['Napoli|Naples', 14.2681, 40.8518],
  ['Torino|Turin', 7.6869, 45.0703],
  ['Palermo', 13.3615, 38.1157],
  ['Genova|Genoa', 8.9463, 44.4056],
  ['Bologna', 11.3426, 44.4949],
  ['Firenze|Florence', 11.2558, 43.7696],
  ['Bari', 16.8719, 41.1171],
  ['Catania', 15.0873, 37.5079],
  ['Venezia|Venice', 12.3155, 45.4408],
  ['Verona', 10.9916, 45.4384],
  ['Messina', 15.5542, 38.1938],
  ['Padova|Padua', 11.8768, 45.4064],
  ['Trieste', 13.7768, 45.6495],
  ['Brescia', 10.2118, 45.5416],
  ['Bergamo', 9.6773, 45.6983],
  ['Parma', 10.3279, 44.8015],
  ['Modena', 10.9252, 44.6471],
  ['Reggio Calabria', 15.6501, 38.1113],
  ['Cagliari', 9.1217, 39.2238],
  ['Perugia', 12.3888, 43.1107],
  ['Pisa', 10.4017, 43.7228],
  ['Siena', 11.3308, 43.3188],
  ['Lecce', 18.1720, 40.3515],
  ['Trento', 11.1217, 46.0748],
  ['Bolzano|Bozen', 11.3548, 46.4983],
  ['Aosta', 7.3201, 45.7370],
  ['Ancona', 13.5189, 43.6158],
  ['Pescara', 14.2147, 42.4618],
  ["L'Aquila", 13.3995, 42.3498],
  ['Potenza', 15.8056, 40.6404],
  ['Campobasso', 14.6559, 41.5603],
  ['Catanzaro', 16.5944, 38.9098],
  ['Sassari', 8.5596, 40.7259],
  ['Como', 9.0852, 45.8081],
  ['Rimini', 12.5683, 44.0678],
  ['Salerno', 14.7681, 40.6824],
  ['Udine', 13.2348, 46.0711],
  ['Ravenna', 12.1987, 44.4184],
  ['Matera', 16.6043, 40.6664],
  ['Siracusa|Syracuse', 15.2866, 37.0755],
  ['Courmayeur', 6.9727, 45.7967],
  ['Cortina d’Ampezzo|Cortina', 12.1357, 46.5405],
  ['Capri', 14.2427, 40.5507],
  ['Etna', 14.9934, 37.7510],
  ['Monte Bianco|Mont Blanc', 6.8652, 45.8326],
  ['Lago di Garda|Lake Garda', 10.6367, 45.6050, true],
  ['Lago di Como|Lake Como', 9.2572, 46.0160, true],
  ['San Marino', 12.4578, 43.9424],
  // Europa
  ['Parigi|Paris', 2.3522, 48.8566],
  ['Londra|London', -0.1276, 51.5072],
  ['Berlino|Berlin', 13.405, 52.52],
  ['Madrid', -3.7038, 40.4168],
  ['Barcellona|Barcelona', 2.1734, 41.3851],
  ['Lisbona|Lisbon|Lisboa', -9.1393, 38.7223],
  ['Porto', -8.6291, 41.1579],
  ['Vienna|Wien', 16.3738, 48.2082],
  ['Zurigo|Zurich|Zürich', 8.5417, 47.3769],
  ['Ginevra|Geneva|Genève', 6.1432, 46.2044],
  ['Berna|Bern', 7.4474, 46.948],
  ['Monaco di Baviera|Munich|München', 11.582, 48.1351],
  ['Francoforte|Frankfurt', 8.6821, 50.1109],
  ['Amburgo|Hamburg', 9.9937, 53.5511],
  ['Colonia|Cologne|Köln', 6.9603, 50.9375],
  ['Amsterdam', 4.9041, 52.3676],
  ['Rotterdam', 4.4777, 51.9244],
  ['Bruxelles|Brussels', 4.3517, 50.8503],
  ['Lussemburgo|Luxembourg', 6.1296, 49.8153],
  ['Copenaghen|Copenhagen|København', 12.5683, 55.6761],
  ['Stoccolma|Stockholm', 18.0686, 59.3293],
  ['Oslo', 10.7522, 59.9139],
  ['Helsinki', 24.9384, 60.1699],
  ['Reykjavík|Reykjavik', -21.9426, 64.1466],
  ['Dublino|Dublin', -6.2603, 53.3498],
  ['Edimburgo|Edinburgh', -3.1883, 55.9533],
  ['Manchester', -2.2426, 53.4808],
  ['Praga|Prague|Praha', 14.4378, 50.0755],
  ['Varsavia|Warsaw|Warszawa', 21.0122, 52.2297],
  ['Cracovia|Kraków|Krakow', 19.945, 50.0647],
  ['Budapest', 19.0402, 47.4979],
  ['Bratislava', 17.1077, 48.1486],
  ['Lubiana|Ljubljana', 14.5058, 46.0569],
  ['Zagabria|Zagreb', 15.9819, 45.815],
  ['Spalato|Split', 16.4402, 43.5081],
  ['Dubrovnik', 18.0944, 42.6507],
  ['Belgrado|Belgrade|Beograd', 20.4489, 44.7866],
  ['Sarajevo', 18.4131, 43.8563],
  ['Podgorica', 19.2594, 42.4304],
  ['Tirana', 19.8187, 41.3275],
  ['Skopje', 21.4254, 41.9981],
  ['Sofia', 23.3219, 42.6977],
  ['Bucarest|Bucharest|București', 26.1025, 44.4268],
  ['Chișinău|Chisinau', 28.8638, 47.0105],
  ['Atene|Athens', 23.7275, 37.9838],
  ['Salonicco|Thessaloniki', 22.9444, 40.6401],
  ['Istanbul', 28.9784, 41.0082],
  ['Ankara', 32.8597, 39.9334],
  ['Kiev|Kyiv', 30.5234, 50.4501],
  ['Minsk', 27.5615, 53.9045],
  ['Vilnius', 25.2797, 54.6872],
  ['Riga', 24.1052, 56.9496],
  ['Tallinn', 24.7536, 59.437],
  ['Mosca|Moscow', 37.6173, 55.7558],
  ['San Pietroburgo|Saint Petersburg', 30.3351, 59.9343],
  ['La Valletta|Valletta', 14.5146, 35.8989],
  ['Nicosia', 33.3823, 35.1856],
  ['Marsiglia|Marseille', 5.3698, 43.2965],
  ['Lione|Lyon', 4.8357, 45.764],
  ['Nizza|Nice', 7.262, 43.7102],
  ['Monaco|Monte Carlo', 7.4246, 43.7384],
  ['Siviglia|Seville|Sevilla', -5.9845, 37.3891],
  ['Valencia', -0.3763, 39.4699],
  ['Andorra la Vella|Andorra', 1.5218, 42.5063],
  ['Tbilisi', 44.8271, 41.7151],
  ['Erevan|Yerevan', 44.5152, 40.1872],
  ['Baku', 49.8671, 40.4093],
  // Africa
  ['Il Cairo|Cairo', 31.2357, 30.0444],
  ['Alessandria d’Egitto|Alexandria', 29.9187, 31.2001],
  ['Tunisi|Tunis', 10.1815, 36.8065],
  ['Algeri|Algiers', 3.0588, 36.7538],
  ['Rabat', -6.8498, 34.0209],
  ['Casablanca', -7.5898, 33.5731],
  ['Marrakech|Marrakesh', -7.9811, 31.6295],
  ['Tripoli', 13.1913, 32.8872],
  ['Khartum|Khartoum', 32.5599, 15.5007],
  ['Addis Abeba|Addis Ababa', 38.7578, 8.9806],
  ['Nairobi', 36.8219, -1.2921],
  ['Mombasa', 39.6682, -4.0435],
  ['Dar es Salaam', 39.2083, -6.7924],
  ['Kampala', 32.5825, 0.3476],
  ['Kigali', 30.0619, -1.9441],
  ['Lagos', 3.3792, 6.5244],
  ['Abuja', 7.3986, 9.0765],
  ['Accra', -0.187, 5.6037],
  ['Dakar', -17.4677, 14.7167],
  ['Abidjan', -4.0083, 5.36],
  ['Kinshasa', 15.2663, -4.4419],
  ['Luanda', 13.2344, -8.8399],
  ['Johannesburg', 28.0473, -26.2041],
  ['Città del Capo|Cape Town', 18.4241, -33.9249],
  ['Pretoria', 28.2293, -25.7479],
  ['Maputo', 32.5732, -25.9692],
  ['Antananarivo', 47.5079, -18.8792],
  ['Harare', 31.0534, -17.8252],
  ['Lusaka', 28.3228, -15.3875],
  ['Windhoek', 17.0658, -22.5609],
  ['Kilimangiaro|Kilimanjaro', 37.3556, -3.0674],
  // Asia e Medio Oriente
  ['Gerusalemme|Jerusalem', 35.2137, 31.7683],
  ['Tel Aviv', 34.7818, 32.0853],
  ['Beirut', 35.5018, 33.8938],
  ['Amman', 35.9106, 31.9539],
  ['Damasco|Damascus', 36.2765, 33.5138],
  ['Baghdad', 44.3661, 33.3152],
  ['Teheran|Tehran', 51.389, 35.6892],
  ['Riad|Riyadh', 46.6753, 24.7136],
  ['Gedda|Jeddah', 39.1925, 21.4858],
  ['La Mecca|Mecca', 39.8262, 21.4225],
  ['Dubai', 55.2708, 25.2048],
  ['Abu Dhabi', 54.3773, 24.4539],
  ['Doha', 51.531, 25.2854],
  ['Kuwait City|Kuwait', 47.9774, 29.3759],
  ['Mascate|Muscat', 58.4059, 23.588],
  ['Kabul', 69.2075, 34.5553],
  ['Islamabad', 73.0479, 33.6844],
  ['Karachi', 67.0011, 24.8607],
  ['Lahore', 74.3587, 31.5204],
  ['Nuova Delhi|New Delhi|Delhi', 77.209, 28.6139],
  ['Mumbai|Bombay', 72.8777, 19.076],
  ['Bangalore|Bengaluru', 77.5946, 12.9716],
  ['Calcutta|Kolkata', 88.3639, 22.5726],
  ['Chennai|Madras', 80.2707, 13.0827],
  ['Katmandu|Kathmandu', 85.324, 27.7172],
  ['Everest', 86.925, 27.9881],
  ['Dacca|Dhaka', 90.4125, 23.8103],
  ['Colombo', 79.8612, 6.9271],
  ['Malé|Male', 73.5093, 4.1755],
  ['Tashkent', 69.2401, 41.2995],
  ['Almaty', 76.8512, 43.222],
  ['Astana', 71.4704, 51.1605],
  ['Pechino|Beijing|Peking', 116.4074, 39.9042],
  ['Shanghai', 121.4737, 31.2304],
  ['Hong Kong', 114.1694, 22.3193],
  ['Canton|Guangzhou', 113.2644, 23.1291],
  ['Shenzhen', 114.0579, 22.5431],
  ['Chengdu', 104.0665, 30.5728],
  ['Xi’an|Xian', 108.9398, 34.3416],
  ['Taipei', 121.5654, 25.033],
  ['Seul|Seoul', 126.978, 37.5665],
  ['Pyongyang', 125.7625, 39.0392],
  ['Tokyo', 139.6503, 35.6762],
  ['Osaka', 135.5023, 34.6937],
  ['Kyoto', 135.7681, 35.0116],
  ['Sapporo', 141.3545, 43.0618],
  ['Ulan Bator|Ulaanbaatar', 106.9057, 47.8864],
  ['Bangkok', 100.5018, 13.7563],
  ['Hanoi', 105.8342, 21.0278],
  ['Ho Chi Minh|Saigon', 106.6297, 10.8231],
  ['Phnom Penh', 104.9282, 11.5564],
  ['Vientiane', 102.6331, 17.9757],
  ['Rangoon|Yangon', 96.1951, 16.8661],
  ['Kuala Lumpur', 101.6869, 3.139],
  ['Singapore', 103.8198, 1.3521],
  ['Giacarta|Jakarta', 106.8456, -6.2088],
  ['Bali|Denpasar', 115.2126, -8.6705],
  ['Manila', 120.9842, 14.5995],
  // Oceania
  ['Sydney', 151.2093, -33.8688],
  ['Melbourne', 144.9631, -37.8136],
  ['Brisbane', 153.0251, -27.4698],
  ['Perth', 115.8605, -31.9505],
  ['Adelaide', 138.6007, -34.9285],
  ['Canberra', 149.13, -35.2809],
  ['Uluru', 131.0369, -25.3444],
  ['Auckland', 174.7633, -36.8485],
  ['Wellington', 174.7762, -41.2865],
  ['Port Moresby', 147.1803, -9.4438],
  ['Suva', 178.4419, -18.1248],
  ['Honolulu', -157.8583, 21.3069],
  // Americhe
  ['New York', -74.006, 40.7128],
  ['Washington', -77.0369, 38.9072],
  ['Boston', -71.0589, 42.3601],
  ['Chicago', -87.6298, 41.8781],
  ['Los Angeles', -118.2437, 34.0522],
  ['San Francisco', -122.4194, 37.7749],
  ['Seattle', -122.3321, 47.6062],
  ['Las Vegas', -115.1398, 36.1699],
  ['Miami', -80.1918, 25.7617],
  ['Houston', -95.3698, 29.7604],
  ['Dallas', -96.797, 32.7767],
  ['Atlanta', -84.388, 33.749],
  ['Denver', -104.9903, 39.7392],
  ['New Orleans', -90.0715, 29.9511],
  ['Anchorage', -149.9003, 61.2181],
  ['Toronto', -79.3832, 43.6532],
  ['Montréal|Montreal', -73.5673, 45.5017],
  ['Vancouver', -123.1207, 49.2827],
  ['Ottawa', -75.6972, 45.4215],
  ['Città del Messico|Mexico City|Ciudad de México', -99.1332, 19.4326],
  ['Cancún|Cancun', -86.8515, 21.1619],
  ['Guatemala', -90.5069, 14.6349],
  ['San José', -84.0907, 9.9281],
  ['Panama', -79.5199, 8.9824],
  ['L’Avana|Havana|La Habana', -82.3666, 23.1136],
  ['Santo Domingo', -69.9312, 18.4861],
  ['San Juan', -66.1057, 18.4655],
  ['Bogotá|Bogota', -74.0721, 4.711],
  ['Caracas', -66.9036, 10.4806],
  ['Quito', -78.4678, -0.1807],
  ['Galápagos|Galapagos', -90.4, -0.65, true],
  ['Lima', -77.0428, -12.0464],
  ['Cusco|Cuzco', -71.9675, -13.5319],
  ['Machu Picchu', -72.545, -13.1631],
  ['La Paz', -68.1193, -16.4897],
  ['Santiago del Cile|Santiago', -70.6693, -33.4489],
  ['Buenos Aires', -58.3816, -34.6037],
  ['Montevideo', -56.1645, -34.9011],
  ['Asunción|Asuncion', -57.5759, -25.2637],
  ['San Paolo|São Paulo|Sao Paulo', -46.6333, -23.5505],
  ['Rio de Janeiro', -43.1729, -22.9068],
  ['Brasília|Brasilia', -47.8825, -15.7942],
  ['Manaus', -60.0217, -3.119],
  ['Salvador', -38.5014, -12.9777],
  ['Ushuaia', -68.303, -54.8019],
  ['Patagonia', -69.0, -45.0, true],
  // regioni e luoghi
  ['Polo Nord|North Pole', 0, 85, true],
  ['Antartide|Antarctica', 0, -80, true],
  ['Groenlandia|Greenland', -42.6, 71.7, true],
  ['Sahara', 13.0, 23.4, true],
  ['Amazzonia|Amazon', -62.2, -3.47, true],
  ['Himalaya', 84.0, 28.6, true],
  ['Alpi|Alps', 10.0, 46.5, true],
  ['Islanda|Iceland', -19.0, 64.96, true],
  ['Sicilia|Sicily', 14.0154, 37.5999, true],
  ['Sardegna|Sardinia', 9.0565, 40.1209, true],
  ['Corsica|Corse', 9.0129, 42.0396, true],
  ['Creta|Crete', 24.8093, 35.2401, true],
  ['Maiorca|Mallorca|Majorca', 2.9, 39.6, true],
  ['Canarie|Canary Islands', -15.5, 28.29, true],
  ['Madeira', -16.9595, 32.7607, true],
  ['Azzorre|Azores', -25.67, 37.74, true],
  ['Capo Nord|North Cape', 25.7836, 71.1685],
]

export interface Place extends MapPoint {
  /** the name shown, the first of the row's */
  name: string
  /** every name the row answers to */
  names: string[]
  /** a region or a lake rather than a point */
  area: boolean
}

let places: Place[] | null = null

export function allPlaces(): Place[] {
  return (places ??= ROWS.map(([names, x, y, area]) => {
    const list = names.split('|')
    return { name: list[0], names: list, x, y, area: !!area }
  }))
}

/** Lower case, no accents, apostrophes of either kind the same: how a search compares. */
export const fold = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’`]/g, "'")
    .toLowerCase()
    .trim()

/**
 * The places that answer to `query`: names that start with it first, then
 * names with a word that does, then names that merely contain it. At most
 * `limit`; nothing for an empty query.
 */
export function searchPlaces(query: string, limit = 8): Place[] {
  const gps = query.trim().match(/^([+-]?\d+(?:\.\d+)?)\s*[,; ]\s*([+-]?\d+(?:\.\d+)?)$/)
  if (gps && Math.abs(+gps[1]) <= 85.051129 && Math.abs(+gps[2]) <= 180) {
    return [{ x:+gps[2], y:+gps[1], name:query.trim(), names:[query.trim()], area:false }]
  }
  const q = fold(query)
  if (!q) return []
  const rank = (p: Place): number => {
    let best = 9
    for (const n of p.names.map(fold)) {
      if (n === q) return 0
      if (n.startsWith(q)) best = Math.min(best, 1)
      else if (n.split(/[\s'-]+/).some((w) => w.startsWith(q))) best = Math.min(best, 2)
      else if (n.includes(q)) best = Math.min(best, 3)
    }
    return best
  }
  return allPlaces()
    .map((p) => ({ p, r: rank(p) }))
    .filter((x) => x.r < 9)
    .sort((a, b) => a.r - b.r || a.p.name.localeCompare(b.p.name))
    .slice(0, limit)
    .map((x) => x.p)
}

/** "45.46° N, 9.19° E": a point as people read it. */
export function formatLonLat(p: MapPoint): string {
  const lat = `${Math.abs(p.y).toFixed(2)}° ${p.y >= 0 ? 'N' : 'S'}`
  const lon = `${Math.abs(p.x).toFixed(2)}° ${p.x >= 0 ? 'E' : 'W'}`
  return `${lat}, ${lon}`
}

/** Kilometres between two points on the Earth, along its surface. */
export function distanceKm(a: MapPoint, b: MapPoint): number {
  const rad = Math.PI / 180
  const h =
    Math.sin(((b.y - a.y) * rad) / 2) ** 2 + Math.cos(a.y * rad) * Math.cos(b.y * rad) * Math.sin(((b.x - a.x) * rad) / 2) ** 2
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** The known place nearest `p`, if one is within `withinKm`: what a marker dropped on a globe is called. */
export function nearestPlace(p: MapPoint, withinKm: number): Place | null {
  let best: Place | null = null
  let d = withinKm
  for (const place of allPlaces()) {
    // Latitude alone bounds the shortest possible distance, including at the date line.
    if (place.area || Math.abs(place.y-p.y)*111>d) continue
    const k = distanceKm(p, place)
    if (k <= d) {
      d = k
      best = place
    }
  }
  return best
}
