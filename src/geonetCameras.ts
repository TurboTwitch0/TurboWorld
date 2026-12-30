import type { Camera } from "./types";

// GeoNet's all.json reports the camera mount in latitude/longitude order.
// Match the mount codes in GeoNet/delta so a pair of lenses shares one pin.
const mounts = {
  RIMK: [-29.267332, -177.907235],
  WHOH: [-37.956903, 177.000764],
  TKAH: [-37.748423, 177.692166],
  TOKR: [-39.094442, 175.641204],
  DISC: [-39.16732, 175.48055],
  KAKA: [-38.9749, 175.694835],
  KMTP: [-39.29642, 175.7663],
  MTSR: [-39.384608, 175.47041],
  TEMO: [-39.062428, 174.073384],
} as const;

const viewpoints = [
  {
    slug: "raoulisland",
    title: "Rangitāhua / Raoul Island",
    mount: "RIMK",
    description: "View from Moumoukai in the Kermadec Islands.",
  },
  {
    slug: "whakatane",
    title: "Whakatāne · Whakaari / White Island",
    mount: "WHOH",
    description: "View towards Whakaari / White Island from Observatory Hill, Whakatāne.",
  },
  {
    slug: "tekaha",
    title: "Te Kaha · Whakaari / White Island",
    mount: "TKAH",
    description: "View towards Whakaari / White Island from Te Kaha.",
  },
  {
    slug: "tongarirotemaaricrater",
    title: "Tongariro · Te Maari crater",
    mount: "TOKR",
    description: "Te Maari crater on Tongariro, seen from Karewarewa.",
  },
  {
    slug: "ruapehunorth",
    title: "Ruapehu · North view",
    mount: "DISC",
    description: "View of the north side of Ruapehu from Discovery Lodge.",
  },
  {
    slug: "tongariro", title: "Tongariro · Mountain view",
    mount: "KAKA", description: "Tongariro from Kakaramea to the north.",
  },
  {
    slug: "ngauruhoe", title: "Ngauruhoe · Summit",
    mount: "DISC", description: "Ngauruhoe from Discovery Lodge to the west.",
  },
  {
    slug: "ruapehueast", title: "Ruapehu · East view",
    mount: "KMTP", description: "East side of Ruapehu from Kaimanawa Tai Ping.",
  },
  {
    slug: "ngauruhoetongariro", title: "Ngauruhoe and Tongariro",
    mount: "KMTP", description: "Both volcanoes from Kaimanawa Tai Ping to the southeast.",
  },
  {
    slug: "ruapehusouth", title: "Ruapehu · South view",
    mount: "MTSR", description: "South side of Ruapehu from Mangateitei.",
  },
  {
    slug: "taranaki",
    title: "Taranaki Maunga",
    mount: "TEMO",
    description: "Taranaki Maunga from New Plymouth on the west coast of the North Island.",
  },
] as const;

/** Latest operator JPEGs from GeoNet's official volcano camera gallery. */
export const geonetCameras: Camera[] = viewpoints.map(
  ({ slug, title, mount, description }) => {
    const [lat, lon] = mounts[mount];
    const providerUrl = `https://www.geonet.org.nz/volcano/cameras/${slug}`;
    const streamUrl = `https://images.geonet.org.nz/volcano/cameras/latest/${slug}.jpg`;
    return {
      id: `geonet-${slug}`,
      kind: "cameras",
      title,
      lat,
      lon,
      description,
      source: "GeoNet · Volcano cameras",
      url: providerUrl,
      details: {
        mode: "image",
        mediaType: "snapshot",
        streamUrl,
        providerUrl,
        operator: "GeoNet",
        network: "geonet",
        site: "geonet:" + mount,
        code: mount,
        locationType: "Volcano camera station",
        country: "New Zealand",
        continent: "Oceania",
        region: "new-zealand",
        autoRefresh: true,
        refreshSeconds: 600,
        supportsMediaTime: false,
      },
    };
  },
);
