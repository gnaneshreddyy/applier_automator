import { describe, expect, it } from "vitest";
import { companyKey, parseRequest, webUrl } from "../src/index.ts";

describe("parseRequest", () => {
  it.each([
    ["Stripe", "Stripe", null],
    ["  stripe.  ", "stripe", null],
    ["Stripe - backend intern", "Stripe", "backend intern"],
    ["Stripe, backend intern", "Stripe", "backend intern"],
    ["Stripe: backend intern role", "Stripe", "backend intern"],
    ["Stripe for a backend intern", "Stripe", "backend intern"],
    ["backend intern at Stripe", "Stripe", "backend intern"],
    ["Apply to Stripe for ML intern", "Stripe", "ML intern"],
    ["Rolls-Royce", "Rolls-Royce", null],
    ["https://linear.app", "https://linear.app", null],
  ])("%s", (text, companyName, roleHint) => {
    expect(parseRequest(text)).toEqual({ companyName, roleHint, instructions: null });
  });

  it("treats later lines as instructions", () => {
    expect(parseRequest("Linear - design engineer\nmention my editor project\n\nkeep it short")).toEqual({
      companyName: "Linear",
      roleHint: "design engineer",
      instructions: "mention my editor project\nkeep it short",
    });
  });

  it.each(["", "   \n ", "..."])("returns null when there is no company: %j", (text) => {
    expect(parseRequest(text)).toBeNull();
  });
});

describe("companyKey", () => {
  it("ignores case, spacing and punctuation", () => {
    expect(companyKey("Hugging Face")).toBe(companyKey("hugging-face"));
  });
  it("keeps non-Latin names distinct", () => {
    expect(companyKey("小米")).not.toBe(companyKey("华为"));
  });
});

describe("webUrl", () => {
  it.each(["javascript:alert(1)", "data:text/html,x", "stripe.com", "http://localhost"])("rejects %s", (value) => {
    expect(webUrl.safeParse(value).success).toBe(false);
  });
  it("accepts https", () => expect(webUrl.parse("https://stripe.com/jobs")).toBe("https://stripe.com/jobs"));
});
