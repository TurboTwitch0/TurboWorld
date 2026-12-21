import { useSyncExternalStore } from "react";
import {
  Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudMoon, CloudRain,
  CloudSnow, CloudSun, Moon, Sun, Thermometer,
} from "lucide-react";
import { weatherText } from "../lib/weather.js";

const unitKey = "turboworld.weatherFahrenheit";

function readPreference() {
  try { return localStorage.getItem(unitKey) === "true"; }
  catch { return false; }
}

let preferred = readPreference();
const listeners = new Set<() => void>();
const onStorage = (event: StorageEvent) => {
  if (event.key !== unitKey && event.key !== null) return;
  preferred = readPreference();
  listeners.forEach(update => update());
};

function subscribe(update: () => void) {
  if (!listeners.size) window.addEventListener("storage", onStorage);
  listeners.add(update);
  return () => {
    listeners.delete(update);
    if (!listeners.size) window.removeEventListener("storage", onStorage);
  };
}

export function useWeatherUnits() {
  const fahrenheit = useSyncExternalStore(subscribe, () => preferred);
  const toggle = () => {
    preferred = !preferred;
    try { localStorage.setItem(unitKey, String(preferred)); }
    catch { /* Keep the selection for this session. */ }
    listeners.forEach(update => update());
  };
  return { fahrenheit, toggle };
}

function weatherNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
export function degrees(value: unknown, fahrenheit: boolean, unit = true) {
  if (!weatherNumber(value)) return "—";
  return Math.round(fahrenheit ? value * 1.8 + 32 : value) + "°" +
    (unit ? (fahrenheit ? "F" : "C") : "");
}
export function percentage(value: unknown) {
  return weatherNumber(value) && value >= 0 && value <= 100
    ? `${Math.round(value)}%` : undefined;
}
export function speed(value: unknown, fahrenheit: boolean) {
  return weatherNumber(value) && value >= 0
    ? `${Math.round(fahrenheit ? value * 0.621371 : value)} ${fahrenheit ? "mph" : "km/h"}`
    : undefined;
}

export function WeatherGlyph({ code, isDay, size }: { code?: unknown; isDay?: unknown; size: number }) {
  const label = weatherText(code);
  const Icon =
    label === "Clear sky" ? (isDay === 0 ? Moon : Sun) :
    label === "Mainly clear" || label === "Partly cloudy" ? (isDay === 0 ? CloudMoon : CloudSun) :
    label === "Overcast" ? Cloud :
    label === "Fog" ? CloudFog :
    label === "Drizzle" || label === "Freezing drizzle" ? CloudDrizzle :
    label === "Rain" || label === "Freezing rain" || label === "Rain showers" ? CloudRain :
    label === "Snow" || label === "Snow showers" ? CloudSnow :
    label === "Thunderstorms" ? CloudLightning : Thermometer;
  return <Icon size={size} role="img" aria-label={label || "Conditions unavailable"} />;
}
