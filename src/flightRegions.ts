export const regionGroups = [
  {
    label: "Americas",
    regions: [
      { id: "new-york", name: "New York", lat: 40.7, lon: -74 },
      { id: "los-angeles", name: "Los Angeles", lat: 34.05, lon: -118.24 },
      { id: "vancouver", name: "Vancouver", lat: 49.28, lon: -123.12 },
      { id: "dallas", name: "Dallas", lat: 32.78, lon: -96.8 },
      { id: "mexico-city", name: "Mexico City", lat: 19.43, lon: -99.13 },
      { id: "sao-paulo", name: "São Paulo", lat: -23.55, lon: -46.63 },
      { id: "buenos-aires", name: "Buenos Aires", lat: -34.604, lon: -58.382 },
      { id: "bogota", name: "Bogotá", lat: 4.71, lon: -74.07 },
    ],
  },
  {
    label: "Europe, Middle East and Africa",
    regions: [
      { id: "london", name: "London", lat: 51.5, lon: -0.12 },
      { id: "paris", name: "Paris", lat: 48.86, lon: 2.35 },
      { id: "frankfurt", name: "Frankfurt", lat: 50.11, lon: 8.68 },
      { id: "dubai", name: "Dubai", lat: 25.2, lon: 55.27 },
      { id: "johannesburg", name: "Johannesburg", lat: -26.2, lon: 28.04 },
      { id: "nairobi", name: "Nairobi", lat: -1.292, lon: 36.822 },
    ],
  },
  {
    label: "Asia and Oceania",
    regions: [
      { id: "delhi", name: "Delhi", lat: 28.61, lon: 77.21 },
      { id: "hong-kong", name: "Hong Kong", lat: 22.32, lon: 114.17 },
      { id: "singapore", name: "Singapore", lat: 1.35, lon: 103.82 },
      { id: "seoul", name: "Seoul", lat: 37.57, lon: 126.98 },
      { id: "tokyo", name: "Tokyo", lat: 35.68, lon: 139.76 },
      { id: "sydney", name: "Sydney", lat: -33.87, lon: 151.21 },
      { id: "auckland", name: "Auckland", lat: -36.85, lon: 174.76 },
    ],
  },
];

export const flightRegions = regionGroups.flatMap(({ regions }) => regions);
