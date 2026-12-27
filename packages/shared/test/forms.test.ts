import { describe, expect, it } from "vitest";
import { isExpectedHost, questionKey } from "../src/index.ts";

describe("isExpectedHost", () => {
  const company = ["https://www.ledgerly.example/about"];
  it("knows job boards, the company's own site, and a site the person vouched for", () => {
    for (const host of ["acme.keka.com", "job-boards.greenhouse.io", "jobs.lever.co", "jobs.ashbyhq.com", "ledgerly.example", "careers.ledgerly.example"]) expect(isExpectedHost(host, company, null)).toBe(true);
    expect(isExpectedHost("jobs.other.example", company, "jobs.other.example")).toBe(true);
  });
  it("is not fooled by lookalikes", () => {
    for (const host of ["evil-keka.com", "keka.com.evil.example", "notledgerly.example", "jobs.other.example"]) expect(isExpectedHost(host, company, null)).toBe(false);
  });
});

it("sees through punctuation and required marks", () => {
  expect(questionKey("Expected Salary (required) *\nin INR")).toBe(questionKey("expected salary"));
  expect(questionKey("Gender")).not.toBe(questionKey("Date of birth"));
});
