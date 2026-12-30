// Approximate public viewpoints, grouped so overlapping directions share a
// marker. The case-sensitive filenames come from the individual park pages.
// Keep original NPS images on the publisher's host. See docs/camera-sources.md.
export const nationalParks = [
  ["yell", "Yellowstone", [
    [45.0297, -110.7054, { mammoth_electric: "North Entrance · Electric Peak" }],
    [44.9764, -110.6995, { mammoth_parade: "Mammoth Hot Springs · Travertine terraces" }],
    [44.7978, -110.4333, {
      washburn_sw: "Mount Washburn south",
      washburn_ne: "Mount Washburn northeast",
    }],
  ]],
  ["glac", "Glacier", [
    [48.51782, -114.02043, { "ApgarLookout-01": "Apgar Mountain summit" }],
    [48.52855, -113.99157, {
      LakeMcDonald1: "Apgar · Lake McDonald 1",
      lakemcdonaldptz: "Apgar · Lake McDonald 2",
    }],
    [48.502, -113.986, { MiddleForkBridge: "West Glacier · Middle Fork Flathead River" }],
  ]],
  ["mora", "Mount Rainier", [
    [46.786, -121.735, {
      mountain: "Paradise · Summit",
      east: "Paradise · Jackson Visitor Center east",
      west: "Paradise · Jackson Visitor Center west",
      tatoosh: "Paradise · Tatoosh Range",
      air: "Paradise · Nisqually Valley",
    }],
    [46.75, -121.811, { longmire: "Longmire" }],
  ]],
  ["lavo", "Lassen Volcanic", [
    [40.439, -121.53, { kyvc_webcam1: "Kohm Yah-mah-nee Visitor Center north" }],
  ]],
  ["zion", "Zion", [
    [37.2094, -112.9804, { camera2: "Temples and Towers of the Virgin" }],
  ]],
  ["grca", "Grand Canyon", [
    [36.066, -112.1175, { air: "Yavapai Point northwest" }],
  ]],
];
