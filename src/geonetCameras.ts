import type { Camera } from "./types";

const viewpoints = [
  {
    slug: "raoulisland",
    title: "Rangitāhua / Raoul Island",
    lat: -29.27,
    lon: -177.92,
    description: "Volcanic island in the Kermadec Islands.",
  },
  {
    slug: "whakatane",
    title: "Whakatāne · Whakaari / White Island",
    lat: -37.95,
    lon: 176.99,
    description: "View towards Whakaari / White Island from Whakatāne.",
  },
  {
    slug: "tekaha",
    title: "Te Kaha · Whakaari / White Island",
    lat: -37.73,
    lon: 177.68,
    description: "View towards Whakaari / White Island from Te Kaha.",
  },
  {
    slug: "tongarirotemaaricrater",
    title: "Tongariro · Te Maari crater",
    lat: -39.13,
    lon: 175.68,
    description: "View of the Te Maari crater area on Tongariro.",
  },
  {
    slug: "ruapehunorth",
    title: "Ruapehu · North view",
    lat: -39.24,
    lon: 175.56,
    description: "View of the north side of Ruapehu.",
  },
  {
    slug: "tongariro", title: "Tongariro · Mountain view",
    lat: -39.13, lon: 175.64, description: "View of the Tongariro volcanic complex.",
  },
  {
    slug: "ngauruhoe", title: "Ngauruhoe · Summit",
    lat: -39.16, lon: 175.63, description: "Volcano view in Tongariro National Park.",
  },
  {
    slug: "ruapehueast", title: "Ruapehu · East view",
    lat: -39.28, lon: 175.62, description: "View of the east side of Ruapehu.",
  },
  {
    slug: "ngauruhoetongariro", title: "Ngauruhoe and Tongariro",
    lat: -39.15, lon: 175.60, description: "Wide view of the two volcanoes.",
  },
  {
    slug: "ruapehusouth", title: "Ruapehu · South view",
    lat: -39.31, lon: 175.56, description: "View of the south side of Ruapehu.",
  },
  {
    slug: "taranaki",
    title: "Taranaki Maunga",
    lat: -39.3,
    lon: 174.1,
    description:
      "View of Taranaki Maunga on the west coast of the North Island.",
  },
];

/** Latest operator JPEGs from GeoNet's official volcano camera gallery. */
export const geonetCameras: Camera[] = viewpoints.map(
  ({ slug, title, lat, lon, description }) => {
    const providerUrl = `https://www.geonet.org.nz/volcano/cameras/${slug}`;
    const streamUrl = `https://images.geonet.org.nz/volcano/cameras/latest/${slug}.jpg`;
    return {
      id: `geonet-${slug}`,
      kind: "cameras",
      title,
      lat,
      lon,
      description: `${description} GeoNet provides periodically updated snapshots. Map location is approximate.`,
      source: "GeoNet · Volcano cameras",
      url: providerUrl,
      details: {
        mode: "image",
        mediaType: "snapshot",
        streamUrl,
        providerUrl,
        operator: "GeoNet",
        locationType: "Outdoor volcano camera · approximate area",
        country: "New Zealand",
        continent: "Oceania",
        region: "new-zealand",
        autoRefresh: true,
        refreshSeconds: 300,
        supportsMediaTime: false,
      },
    };
  },
);
