import { z } from "zod";

/** Links end up as clickable hrefs, so only real web addresses are allowed (never `javascript:`). */
export const webUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => {
    try {
      const { protocol, hostname } = new URL(value);
      return (protocol === "https:" || protocol === "http:") && hostname.includes(".");
    } catch {
      return false;
    }
  }, "Must be a full web address starting with https://");

/** Trims, and turns an empty string into null so "not filled in" has one representation. */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);
