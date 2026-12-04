import { createHash } from "node:crypto";
import { between, randomFor } from "../load/lib/random.js";
import { positionAlong, type Route, routeOf } from "../load/lib/routes.js";
import type { Point } from "../load/lib/schedule.js";

/** Two invented routes (no real place): the phones go back and forth along them. */
const routes = [
  routeOf("north", [
    [20.0, 10.0],
    [20.01, 10.02],
    [20.03, 10.03],
    [20.06, 10.05],
    [20.1, 10.06],
  ]),
  routeOf("east", [
    [20.0, 10.1],
    [20.04, 10.09],
    [20.07, 10.12],
    [20.12, 10.13],
    [20.2, 10.12],
  ]),
];
const wifiNames = ["Home-5G", "Café-Ünïcode", "日本語-WiFi", "Büro 2.4", "Guest"];

export interface Row {
  at: number;
  point: Point;
  wifi: string | null;
  /** The members of `extra` as text, in the order written: numbers keep their written form. */
  extra: [string, string][];
}

const round = (value: number, places: number) => Number(value.toFixed(places));

/** The position of a whole second `at` (ms) of a day's stream: where the phone is, and what it also writes. */
export function rowAt(day: number, at: number, random: () => number): Row {
  const route = routes[day % routes.length] as Route;
  const along = (at / 1000) * 1.2 + between(random, 0, 40);
  const here = positionAlong(route, along);
  const moving = random() < 0.6;
  const speedMs = moving ? round(between(random, 0.5, 14), 2) : null;
  const point: Point = {
    t: 0,
    lon: round(here.lon + between(random, -0.00003, 0.00003), 6),
    lat: round(here.lat + between(random, -0.00003, 0.00003), 6),
    speedMs,
    course: moving ? round(here.bearing, 1) : null,
    accuracyM: round(between(random, 3, 40), 1),
    altitudeM: round(between(random, 5, 120), 1),
    motion: moving ? ["driving", "automotive"] : ["stationary"],
    battery: round(between(random, 0.2, 1), 2),
    moving,
    mode: null,
  };
  const wifi =
    !moving && random() < 0.5 ? (wifiNames[Math.floor(random() * wifiNames.length)] ?? null) : null;
  const odd = random() < 0.1;
  const extra: [string, string][] = [
    ["pauses", "false"],
    ["activity", '"other"'],
    ["desired_accuracy", odd ? "10.0" : "10"],
    ["deferred", odd ? "0.50" : "0"],
  ];
  return { at, point, wifi, extra };
}

/** The version-7 UUID of the n-th made-up row of a kind (the time in its first 48 bits is the end of the history). */
export function uuidOf(seed: number, kind: string, n: number, atMs: number): string {
  const random = randomFor("t24", "uuid", seed, kind, n);
  const hex = (bits: number) => Math.floor(random() * 2 ** bits).toString(16);
  const time = atMs.toString(16).padStart(12, "0");
  const tail = hex(32).padStart(8, "0") + hex(32).padStart(8, "0");
  const variant = (8 + Math.floor(random() * 4)).toString(16);
  return `${time.slice(0, 8)}-${time.slice(8)}-7${hex(12).padStart(3, "0")}-${variant}${hex(12).padStart(3, "0")}-${tail.slice(0, 8)}${tail.slice(8, 12)}`;
}

/** A made-up secret (a device token, a session token): 43 characters, the same for the same seed and name. */
export const secretOf = (seed: number, name: string): string =>
  createHash("sha256").update(`t24-${seed}-${name}`).digest("base64url");
