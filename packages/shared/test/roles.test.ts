import { describe, expect, it } from "vitest";
import { mentions, roleIds, suggestRoles } from "../src/index.ts";

describe("suggestRoles", () => {
  it("reads a Java and Kafka resume as backend, not full-stack", () => {
    const skills = "Java, Spring Boot, Kafka, Redis, PostgreSQL, Microservices, Docker, HTML, JavaScript";
    expect(suggestRoles(skills)[0]).toBe("backend");
    expect(suggestRoles(skills)).not.toContain("fullstack");
  });
  it("reads a MERN resume as full-stack first", () => {
    const skills = "React.js, Node.js, Express.js, MongoDB, JavaScript, Tailwind CSS, Redux, REST APIs";
    expect(suggestRoles(skills).slice(0, 2)).toEqual(["fullstack", "frontend"]);
  });
  it("reads a machine learning resume", () => {
    expect(suggestRoles("Python, PyTorch, TensorFlow, Computer Vision, OpenCV, Pandas, NumPy")[0]).toBe("ml");
  });
  it("does not guess from one or two stray words", () => {
    expect(suggestRoles("MS Office, communication, Python")).toEqual([]);
  });
});

describe("mentions", () => {
  it.each([
    ["JavaScript only", "java", false],
    ["Java, C++", "java", true],
    ["Google Cloud", "go", false],
    ["Go, Rust", "go", true],
    ["Go.", "go", true],
    ["Node.js", "node.js", true],
    ["React.js", "react", false],
    ["React Native", "react", true],
  ])("%s / %s", (text, term, expected) => expect(mentions(text, term)).toBe(expected));
});

it("has no duplicate role ids", () => expect(new Set(roleIds).size).toBe(roleIds.length));
