import { describe, expect, it } from "vitest";

type Observation = { id: string; result: "pass" | "fail" };

function summarizeResults(observations: readonly Observation[]): {
  passed: string[];
  failed: string[];
} {
  const latestResults = new Map<string, Observation["result"]>();
  for (const { id, result } of observations) {
    latestResults.set(id, result);
  }

  const passed: string[] = [];
  const failed: string[] = [];
  for (const [id, result] of latestResults) {
    if (result === "pass") {
      passed.push(id);
    } else {
      failed.push(id);
    }
  }

  return { passed: passed.sort(), failed: failed.sort() };
}

describe("summarizeResults", () => {
  it("returns two empty arrays for empty input", () => {
    expect(summarizeResults([])).toEqual({ passed: [], failed: [] });
  });

  it("includes each ID only under its last observed result", () => {
    expect(
      summarizeResults([
        { id: "recovered", result: "fail" },
        { id: "regressed", result: "pass" },
        { id: "recovered", result: "pass" },
        { id: "regressed", result: "fail" },
      ]),
    ).toEqual({ passed: ["recovered"], failed: ["regressed"] });
  });

  it("sorts both arrays by default string order", () => {
    expect(
      summarizeResults([
        { id: "2", result: "pass" },
        { id: "4", result: "fail" },
        { id: "10", result: "pass" },
        { id: "30", result: "fail" },
      ]),
    ).toEqual({ passed: ["10", "2"], failed: ["30", "4"] });
  });

  it("leaves input contents and order unchanged", () => {
    const input: Observation[] = [
      { id: "b", result: "fail" },
      { id: "a", result: "pass" },
      { id: "b", result: "pass" },
    ];
    const original = input.map((observation) => ({ ...observation }));

    expect(summarizeResults(input)).toEqual({ passed: ["a", "b"], failed: [] });
    expect(input).toEqual(original);
  });

  it("accepts a frozen array of frozen observations", () => {
    const input = Object.freeze([
      Object.freeze({ id: "b", result: "fail" }),
      Object.freeze({ id: "a", result: "fail" }),
      Object.freeze({ id: "b", result: "pass" }),
    ]);

    expect(summarizeResults(input)).toEqual({ passed: ["b"], failed: ["a"] });
  });
});
