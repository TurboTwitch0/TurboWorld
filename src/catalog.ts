/** Curated reference locations, not live telemetry. Coordinates are approximate. */
export type Observation = {
  id: string;
  kind: string;
  title: string;
  lat: number;
  lon: number;
  description: string;
  time?: string | number;
  url?: string;
  source: string;
  details?: Record<string, unknown>;
};

export type SourceMode = "live" | "reference" | "requires-provider";
export type LayerDefinition = {
  id: string;
  label: string;
  color: string;
  description: string;
  mode: SourceMode;
};
export type LayerGroup = {
  id: string;
  label: string;
  layers: LayerDefinition[];
};

export const layerGroups: LayerGroup[] = [
  {
    id: "observation",
    label: "LIVE OBSERVATION",
    layers: [
      {
        id: "countries",
        label: "Country profiles",
        color: "#8bbaba",
        description:
          "177 country boundaries and profiles with dated World Bank indicators.",
        mode: "reference",
      },
      {
        id: "broadcasts",
        label: "Live TV & broadcasts",
        color: "#c19aff",
        description:
          "Official public live broadcast streams. Map pins identify broadcaster headquarters.",
        mode: "live",
      },
      {
        id: "radar",
        label: "Weather radar",
        color: "#7bbaef",
        description:
          "Latest available precipitation radar from RainViewer, with observation time.",
        mode: "live",
      },
      {
        id: "earthquakes",
        label: "Earthquakes",
        color: "#ffac66",
        description: "USGS earthquakes reported in the last 24 hours.",
        mode: "live",
      },
      {
        id: "events",
        label: "Natural events",
        color: "#f07c69",
        description:
          "Open natural events from NASA EONET: wildfires, volcanoes, storms and ice.",
        mode: "live",
      },
      {
        id: "flights",
        label: "Aircraft",
        color: "#2dd7cc",
        description:
          "Public ADS-B positions near the current map location; coverage varies.",
        mode: "live",
      },
      {
        id: "flightTrails",
        label: "Regional flight trails",
        color: "#65c7d4",
        description:
          "Show paths from recent ADS-B reports for visible aircraft. Trails build as new positions arrive.",
        mode: "live",
      },
      {
        id: "iss",
        label: "Space station",
        color: "#a99df5",
        description: "Current International Space Station position.",
        mode: "live",
      },
      {
        id: "cameras",
        label: "Public cameras",
        color: "#5cafff",
        description:
          "Continuous live webcams across continents, plus separate Caltrans snapshots/video and TfL recent traffic clips. Playback status is checked in each player.",
        mode: "live",
      },
      {
        id: "weather",
        label: "Local weather",
        color: "#8bcfe7",
        description:
          "Current conditions and forecast at your selected location via Open-Meteo.",
        mode: "live",
      },
    ],
  },
  {
    id: "infrastructure",
    label: "INFRASTRUCTURE",
    layers: [
      {
        id: "airports",
        label: "Airports",
        color: "#82b4df",
        description:
          "Curated major airport locations. Open official airport information from each card.",
        mode: "reference",
      },
      {
        id: "ports",
        label: "Seaports",
        color: "#60c3b7",
        description:
          "Curated major port locations; arrivals and congestion are not live.",
        mode: "reference",
      },
      {
        id: "power",
        label: "Power plants",
        color: "#e2c878",
        description:
          "Selected hydro, nuclear, solar and wind facilities; reference information.",
        mode: "reference",
      },
      {
        id: "markets",
        label: "Stock exchanges",
        color: "#a6c783",
        description:
          "Reference locations of major exchanges. No live prices are supplied.",
        mode: "reference",
      },
    ],
  },
  {
    id: "connections",
    label: "PROVIDER CONNECTIONS",
    layers: [
      {
        id: "ships",
        label: "AIS vessels",
        color: "#59c5ea",
        description:
          "Requires a licensed AIS source. No vessel positions are simulated.",
        mode: "requires-provider",
      },
      {
        id: "conflict",
        label: "Conflict intelligence",
        color: "#e27480",
        description:
          "Requires a verified, licensed incident feed. No current frontlines are inferred.",
        mode: "requires-provider",
      },
      {
        id: "cables",
        label: "Submarine cables",
        color: "#c591df",
        description:
          "Requires an authoritative cable route dataset and its licence.",
        mode: "requires-provider",
      },
    ],
  },
];
export const layers: LayerDefinition[] = layerGroups.flatMap(
  (group) => group.layers,
);

const reference = (
  id: string,
  kind: string,
  title: string,
  lat: number,
  lon: number,
  description: string,
  url: string,
  source: string,
  details: Record<string, unknown> = {},
): Observation => ({
  id,
  kind,
  title,
  lat,
  lon,
  description,
  url,
  source,
  details: {
    dataType: "Reference location",
    coordinates: "Approximate",
    ...details,
  },
});

export const staticObservations: Observation[] = [
  reference(
    "airport-jfk",
    "airports",
    "John F. Kennedy International",
    40.6413,
    -73.7781,
    "New York, United States · JFK / KJFK. Official airport information; flight movements are not included in this reference record.",
    "https://www.jfkairport.com/",
    "Port Authority of New York and New Jersey",
    { code: "JFK", country: "United States" },
  ),
  reference(
    "airport-lhr",
    "airports",
    "London Heathrow",
    51.47,
    -0.4543,
    "London, United Kingdom · LHR / EGLL.",
    "https://www.heathrow.com/",
    "Heathrow Airport",
    { code: "LHR", country: "United Kingdom" },
  ),
  reference(
    "airport-cdg",
    "airports",
    "Paris Charles de Gaulle",
    49.0097,
    2.5479,
    "Paris, France · CDG / LFPG.",
    "https://www.parisaeroport.fr/en",
    "Groupe ADP",
    { code: "CDG", country: "France" },
  ),
  reference(
    "airport-dxb",
    "airports",
    "Dubai International",
    25.2532,
    55.3657,
    "Dubai, United Arab Emirates · DXB / OMDB.",
    "https://www.dubaiairports.ae/",
    "Dubai Airports",
    { code: "DXB", country: "United Arab Emirates" },
  ),
  reference(
    "airport-hnd",
    "airports",
    "Tokyo Haneda",
    35.5494,
    139.7798,
    "Tokyo, Japan · HND / RJTT.",
    "https://tokyo-haneda.com/en/",
    "Tokyo Haneda Airport",
    { code: "HND", country: "Japan" },
  ),
  reference(
    "airport-sin",
    "airports",
    "Singapore Changi",
    1.3644,
    103.9915,
    "Singapore · SIN / WSSS.",
    "https://www.changiairport.com/",
    "Changi Airport Group",
    { code: "SIN", country: "Singapore" },
  ),
  reference(
    "airport-syd",
    "airports",
    "Sydney Kingsford Smith",
    -33.9399,
    151.1753,
    "Sydney, Australia · SYD / YSSY.",
    "https://www.sydneyairport.com.au/",
    "Sydney Airport",
    { code: "SYD", country: "Australia" },
  ),
  reference(
    "airport-lax",
    "airports",
    "Los Angeles International",
    33.9416,
    -118.4085,
    "Los Angeles, United States · LAX / KLAX.",
    "https://www.flylax.com/",
    "Los Angeles World Airports",
    { code: "LAX", country: "United States" },
  ),
  reference(
    "airport-gru",
    "airports",
    "São Paulo Guarulhos",
    -23.4356,
    -46.4731,
    "São Paulo, Brazil · GRU / SBGR.",
    "https://www.gru.com.br/en",
    "GRU Airport",
    { code: "GRU", country: "Brazil" },
  ),
  reference(
    "airport-jnb",
    "airports",
    "O. R. Tambo International",
    -26.1337,
    28.242,
    "Johannesburg, South Africa · JNB / FAOR.",
    "https://www.airports.co.za/airports/or-tambo-international-airport",
    "Airports Company South Africa",
    { code: "JNB", country: "South Africa" },
  ),
  reference(
    "airport-ams",
    "airports",
    "Amsterdam Schiphol",
    52.3105,
    4.7683,
    "Amsterdam, Netherlands · AMS / EHAM.",
    "https://www.schiphol.nl/en/",
    "Royal Schiphol Group",
    { code: "AMS", country: "Netherlands" },
  ),
  reference(
    "airport-fra",
    "airports",
    "Frankfurt Airport",
    50.0379,
    8.5622,
    "Frankfurt, Germany · FRA / EDDF.",
    "https://www.frankfurt-airport.com/en.html",
    "Fraport",
    { code: "FRA", country: "Germany" },
  ),
  reference(
    "airport-ist",
    "airports",
    "Istanbul Airport",
    41.2753,
    28.7519,
    "Istanbul, Türkiye · IST / LTFM.",
    "https://www.istairport.com/en/",
    "İGA Istanbul Airport",
    { code: "IST", country: "Türkiye" },
  ),
  reference(
    "airport-hkg",
    "airports",
    "Hong Kong International",
    22.308,
    113.9185,
    "Hong Kong · HKG / VHHH.",
    "https://www.hongkongairport.com/",
    "Airport Authority Hong Kong",
    { code: "HKG", country: "Hong Kong" },
  ),
  reference(
    "airport-del",
    "airports",
    "Indira Gandhi International",
    28.5562,
    77.1,
    "New Delhi, India · DEL / VIDP.",
    "https://www.newdelhiairport.in/",
    "Delhi International Airport",
    { code: "DEL", country: "India" },
  ),

  reference(
    "port-la",
    "ports",
    "Port of Los Angeles",
    33.7414,
    -118.2589,
    "San Pedro Bay, United States. Reference port location; no live AIS, congestion or arrivals feed is connected.",
    "https://www.portoflosangeles.org/",
    "Port of Los Angeles",
    { country: "United States" },
  ),
  reference(
    "port-rotterdam",
    "ports",
    "Port of Rotterdam",
    51.9494,
    4.1453,
    "Rotterdam, Netherlands. Approximate central harbour location.",
    "https://www.portofrotterdam.com/en",
    "Port of Rotterdam Authority",
    { country: "Netherlands" },
  ),
  reference(
    "port-singapore",
    "ports",
    "Port of Singapore",
    1.2644,
    103.8403,
    "Singapore. Approximate central harbour location.",
    "https://www.mpa.gov.sg/",
    "Maritime and Port Authority of Singapore",
    { country: "Singapore" },
  ),
  reference(
    "port-yangshan",
    "ports",
    "Shanghai Yangshan Deep-Water Port",
    30.6304,
    122.0616,
    "Shanghai, China. Yangshan deep-water terminal location.",
    "https://en.portshanghai.com.cn/",
    "Shanghai International Port Group",
    { country: "China" },
  ),
  reference(
    "port-busan",
    "ports",
    "Port of Busan",
    35.0767,
    129.0575,
    "Busan, South Korea. Approximate North Port location.",
    "https://www.busanpa.com/eng/",
    "Busan Port Authority",
    { country: "South Korea" },
  ),
  reference(
    "port-jebel-ali",
    "ports",
    "Jebel Ali Port",
    25.0031,
    55.0614,
    "Dubai, United Arab Emirates.",
    "https://www.dpworld.com/en/uae/ports-and-terminals/jebel-ali-port",
    "DP World",
    { country: "United Arab Emirates" },
  ),
  reference(
    "port-hamburg",
    "ports",
    "Port of Hamburg",
    53.532,
    9.966,
    "Hamburg, Germany. Approximate central harbour location.",
    "https://www.hafen-hamburg.de/en/",
    "Port of Hamburg Marketing",
    { country: "Germany" },
  ),
  reference(
    "port-nynj",
    "ports",
    "Port of New York and New Jersey",
    40.67,
    -74.15,
    "Newark Bay, United States. Approximate Port Newark terminal location.",
    "https://www.panynj.gov/port/en/index.html",
    "Port Authority of New York and New Jersey",
    { country: "United States" },
  ),
  reference(
    "port-santos",
    "ports",
    "Port of Santos",
    -23.9582,
    -46.3043,
    "Santos, Brazil. Approximate central harbour location.",
    "https://www.portodesantos.com.br/en/",
    "Santos Port Authority",
    { country: "Brazil" },
  ),
  reference(
    "port-botany",
    "ports",
    "Port Botany",
    -33.972,
    151.212,
    "Sydney, Australia.",
    "https://www.nswports.com.au/port-botany",
    "NSW Ports",
    { country: "Australia" },
  ),

  reference(
    "power-three-gorges",
    "power",
    "Three Gorges Dam",
    30.823,
    111.003,
    "Hubei, China · hydroelectric generation. Reference facility location; output is not live.",
    "https://www.ctg.com.cn/ctgenglish/",
    "China Three Gorges Corporation",
    { technology: "Hydroelectric", country: "China" },
  ),
  reference(
    "power-itaipu",
    "power",
    "Itaipu Dam",
    -25.407,
    -54.588,
    "Brazil–Paraguay border · hydroelectric generation.",
    "https://www.itaipu.gov.br/en",
    "Itaipu Binacional",
    { technology: "Hydroelectric", country: "Brazil / Paraguay" },
  ),
  reference(
    "power-hoover",
    "power",
    "Hoover Dam",
    36.016,
    -114.738,
    "Nevada–Arizona border, United States · hydroelectric generation.",
    "https://www.usbr.gov/lc/hooverdam/",
    "US Bureau of Reclamation",
    { technology: "Hydroelectric", country: "United States" },
  ),
  reference(
    "power-palo-verde",
    "power",
    "Palo Verde Generating Station",
    33.389,
    -112.865,
    "Arizona, United States · nuclear generation.",
    "https://www.paloverde.com/",
    "Palo Verde Generating Station",
    { technology: "Nuclear", country: "United States" },
  ),
  reference(
    "power-sizewell",
    "power",
    "Sizewell B",
    52.215,
    1.619,
    "Suffolk, United Kingdom · nuclear generation.",
    "https://www.edfenergy.com/energy/power-stations/sizewell-b",
    "EDF Energy",
    { technology: "Nuclear", country: "United Kingdom" },
  ),
  reference(
    "power-olkiluoto",
    "power",
    "Olkiluoto Nuclear Power Plant",
    61.236,
    21.44,
    "Eurajoki, Finland · nuclear generation.",
    "https://www.tvo.fi/en/index/production/plantunits.html",
    "Teollisuuden Voima",
    { technology: "Nuclear", country: "Finland" },
  ),
  reference(
    "power-noor",
    "power",
    "Noor Ouarzazate Solar Complex",
    30.987,
    -6.861,
    "Ouarzazate, Morocco · solar generation.",
    "https://www.masen.ma/en",
    "Moroccan Agency for Sustainable Energy",
    { technology: "Solar", country: "Morocco" },
  ),
  reference(
    "power-bhadla",
    "power",
    "Bhadla Solar Park",
    27.54,
    71.915,
    "Rajasthan, India · solar generation.",
    "https://energy.rajasthan.gov.in/",
    "Government of Rajasthan Energy Department",
    { technology: "Solar", country: "India" },
  ),
  reference(
    "power-hornsea",
    "power",
    "Hornsea One Offshore Wind Farm",
    53.885,
    1.79,
    "North Sea, United Kingdom · approximate centre of offshore wind farm.",
    "https://hornseaprojectone.co.uk/",
    "Ørsted / Hornsea One",
    { technology: "Offshore wind", country: "United Kingdom" },
  ),
  reference(
    "power-tumut",
    "power",
    "Tumut 3 Power Station",
    -35.585,
    148.294,
    "New South Wales, Australia · hydroelectric generation.",
    "https://www.snowyhydro.com.au/generation/the-snowy-scheme/",
    "Snowy Hydro",
    { technology: "Hydroelectric", country: "Australia" },
  ),

  reference(
    "exchange-nyse",
    "markets",
    "New York Stock Exchange",
    40.7069,
    -74.0113,
    "New York, United States. Exchange location only; no live quotes or trading status.",
    "https://www.nyse.com/",
    "NYSE",
    { country: "United States" },
  ),
  reference(
    "exchange-nasdaq",
    "markets",
    "Nasdaq MarketSite",
    40.7569,
    -73.9865,
    "Times Square, New York. Public MarketSite reference location; not a physical trading floor.",
    "https://www.nasdaq.com/",
    "Nasdaq",
    { country: "United States" },
  ),
  reference(
    "exchange-lse",
    "markets",
    "London Stock Exchange",
    51.5143,
    -0.0993,
    "London, United Kingdom. Exchange location only; no live quotes or trading status.",
    "https://www.londonstockexchange.com/",
    "London Stock Exchange",
    { country: "United Kingdom" },
  ),
  reference(
    "exchange-tse",
    "markets",
    "Tokyo Stock Exchange",
    35.6822,
    139.7779,
    "Tokyo, Japan. Exchange location only; no live quotes or trading status.",
    "https://www.jpx.co.jp/english/",
    "Japan Exchange Group",
    { country: "Japan" },
  ),
  reference(
    "exchange-hkex",
    "markets",
    "Hong Kong Exchanges and Clearing",
    22.2854,
    114.1582,
    "Hong Kong. Approximate Exchange Square location; no live quotes or trading status.",
    "https://www.hkex.com.hk/",
    "HKEX",
    { country: "Hong Kong" },
  ),
  reference(
    "exchange-sgx",
    "markets",
    "Singapore Exchange",
    1.2796,
    103.8504,
    "Singapore. Exchange location only; no live quotes or trading status.",
    "https://www.sgx.com/",
    "Singapore Exchange",
    { country: "Singapore" },
  ),
];

/** Official webcam pages were checked as public HTML (HTTP 200).
 * Streams are opened on their operator's site; no third-party video is represented as a local live feed.
 */
export const starterCameras: Observation[] = [
  reference(
    "camera-yosemite",
    "cameras",
    "Yosemite Valley webcams",
    37.7489,
    -119.5881,
    "Official National Park Service webcam directory for Yosemite. Available views and refresh intervals are controlled by the park.",
    "https://www.nps.gov/yose/learn/photosmultimedia/webcams.htm",
    "US National Park Service",
    {
      mode: "external",
      providerUrl:
        "https://www.nps.gov/yose/learn/photosmultimedia/webcams.htm",
      location: "California, United States",
    },
  ),
  reference(
    "camera-old-faithful",
    "cameras",
    "Yellowstone · Old Faithful",
    44.4605,
    -110.8281,
    "Official Yellowstone webcam directory, including Old Faithful. Open the provider to see available live and still views.",
    "https://www.nps.gov/yell/learn/photosmultimedia/webcams.htm",
    "US National Park Service",
    {
      mode: "external",
      providerUrl:
        "https://www.nps.gov/yell/learn/photosmultimedia/webcams.htm",
      location: "Wyoming, United States",
    },
  ),
  reference(
    "camera-grand-canyon",
    "cameras",
    "Grand Canyon webcams",
    36.0579,
    -112.143,
    "Official Grand Canyon webcam directory. Camera availability and weather vary.",
    "https://www.nps.gov/grca/learn/photosmultimedia/webcams.htm",
    "US National Park Service",
    {
      mode: "external",
      providerUrl:
        "https://www.nps.gov/grca/learn/photosmultimedia/webcams.htm",
      location: "Arizona, United States",
    },
  ),
  reference(
    "camera-katmai",
    "cameras",
    "Katmai · Brooks Falls",
    58.555,
    -155.791,
    "Official Katmai National Park webcam page. Wildlife cameras may operate seasonally.",
    "https://www.nps.gov/katm/learn/photosmultimedia/webcams.htm",
    "US National Park Service",
    {
      mode: "external",
      providerUrl:
        "https://www.nps.gov/katm/learn/photosmultimedia/webcams.htm",
      location: "Alaska, United States",
    },
  ),
  reference(
    "camera-rainier",
    "cameras",
    "Mount Rainier webcams",
    46.786,
    -121.735,
    "Official Mount Rainier webcam directory. Weather, maintenance and seasonal conditions can interrupt cameras.",
    "https://www.nps.gov/mora/learn/photosmultimedia/webcams.htm",
    "US National Park Service",
    {
      mode: "external",
      providerUrl:
        "https://www.nps.gov/mora/learn/photosmultimedia/webcams.htm",
      location: "Washington, United States",
    },
  ),
];

export const sourceInfo: {
  id: string;
  name: string;
  url: string;
  description: string;
  mode: SourceMode;
}[] = [
  {
    id: "earthquakes",
    name: "USGS Earthquake Hazards Program",
    url: "https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php",
    description:
      "Reported earthquakes for the last day. USGS event times and magnitudes can be revised.",
    mode: "live",
  },
  {
    id: "events",
    name: "NASA EONET",
    url: "https://eonet.gsfc.nasa.gov/docs/v3",
    description:
      "Curated natural-event metadata with source citations; an active event is not a live satellite video.",
    mode: "live",
  },
  {
    id: "flights",
    name: "ADSB.lol community network",
    url: "https://adsb.lol/docs/",
    description:
      "Public aircraft positions from ADSB.lol where available. Coverage is not global or complete; no flight history is invented.",
    mode: "live",
  },
  {
    id: "iss",
    name: "Where the ISS at?",
    url: "https://wheretheiss.at/w/developer",
    description:
      "Current ISS position. Orbital passes and future tracks require separate propagation.",
    mode: "live",
  },
  {
    id: "weather",
    name: "Open-Meteo",
    url: "https://open-meteo.com/en/docs",
    description:
      "Modelled current weather and forecasts with timezone and measurement units. Review the provider terms for commercial use.",
    mode: "live",
  },
  {
    id: "cameras",
    name: "US National Park Service webcams",
    url: "https://www.nps.gov/subjects/watchingwildlife/webcams.htm",
    description:
      "Official operator pages. Starter cameras are external links, not locally relayed streams. Custom camera URLs remain on your device.",
    mode: "reference",
  },
  {
    id: "infrastructure",
    name: "Official infrastructure operators",
    url: "https://www.openstreetmap.org/copyright",
    description:
      "Small curated reference catalogue; each record links its official airport, port, utility or exchange. Coordinates are approximate. Map attribution is displayed separately.",
    mode: "reference",
  },
  {
    id: "ships",
    name: "AIS vessel provider required",
    url: "https://aisstream.io/",
    description:
      "Connect an authorised AIS provider to supply vessel positions. TurboWorld does not include a global AIS subscription or simulate live vessels.",
    mode: "requires-provider",
  },
  {
    id: "conflict",
    name: "Verified conflict feed required",
    url: "https://ucdp.uu.se/",
    description:
      "A current verified incident dataset and its usage terms are required. Historical UCDP data does not establish current frontlines.",
    mode: "requires-provider",
  },
  {
    id: "cables",
    name: "Cable route dataset required",
    url: "https://www.submarinecablemap.com/",
    description:
      "Authoritative route data is not bundled. Confirm permission and attribution before importing a cable dataset.",
    mode: "requires-provider",
  },
];
