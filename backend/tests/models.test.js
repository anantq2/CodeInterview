import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import Problem, { PUBLIC_PROBLEM_PROJECTION } from "../src/models/Problem.js";
import Submission, { SUBMISSION_STATUSES } from "../src/models/Submission.js";
import UserProgress from "../src/models/UserProgress.js";

test("Problem model validates fields, enforces default select:false protections, and serializes safely", () => {
  // Check hidden-by-default paths
  assert.equal(Problem.schema.path("testCases").options.select, false);
  assert.equal(Problem.schema.path("referenceSolutions").options.select, false);
  assert.equal(Problem.schema.path("editorial").options.select, false);
  assert.equal(Problem.schema.path("runnerConfig.codeTemplate").options.select, false);
  assert.equal(PUBLIC_PROBLEM_PROJECTION.testCases, undefined);
  assert.equal(PUBLIC_PROBLEM_PROJECTION["runnerConfig.codeTemplate"], undefined);

  const validProblem = new Problem({
    slug: "two-sum",
    title: "Two Sum",
    orderIndex: 1,
    difficulty: "Easy",
    category: "Array • Hash Table",
    tags: ["Array", "Hash Table"],
    description: {
      text: "Find two numbers adding up to target.",
      notes: ["Assume one valid answer."],
    },
    examples: [{ input: "nums = [2,7], target = 9", output: "[0,1]" }],
    constraints: ["2 <= nums.length <= 10^4"],
    starterCode: {
      javascript: "function twoSum(nums, target) {}",
      python: "def twoSum(nums, target):",
      java: "class Solution {}",
      cpp: "class Solution {};",
    },
    runnerConfig: {
      mode: "return_value",
      checker: "unordered_array",
      codeTemplate: { javascript: "SECRET_TEMPLATE" },
    },
    testCases: [
      { input: "[2,7]\n9", expectedOutput: "[0,1]", isHidden: false, weight: 1 },
      { input: "[3,3]\n6", expectedOutput: "[0,1]", isHidden: true, weight: 2 },
    ],
    referenceSolutions: { javascript: "SECRET_REFERENCE_SOLUTION" },
    isPublished: true,
  });

  assert.equal(validProblem.validateSync(), undefined);

  const publicJson = validProblem.toPublicJSON({ includePublicTests: true });
  assert.equal(publicJson.slug, "two-sum");
  assert.equal(publicJson.publicTestCases.length, 1);
  assert.equal(publicJson.publicTestCases[0].input, "[2,7]\n9");
  assert.equal("testCases" in publicJson, false);
  assert.equal("referenceSolutions" in publicJson, false);
  assert.equal("codeTemplate" in (publicJson.runnerMeta || {}), false);

  // Invalid slug / difficulty fails validation
  const invalidProblem = new Problem({
    slug: "Two Sum!",
    title: "Two Sum",
    difficulty: "Extreme",
    description: { text: "desc" },
  });
  const validationErr = invalidProblem.validateSync();
  assert.ok(validationErr?.errors?.slug);
  assert.ok(validationErr?.errors?.difficulty);

  // Indexes present for filtering, search, pagination
  const indexKeys = Problem.schema.indexes().map(([fields]) => Object.keys(fields));
  assert.ok(indexKeys.some((k) => k.includes("slug")));
  assert.ok(indexKeys.some((k) => k.includes("difficulty") && k.includes("orderIndex")));
  assert.ok(indexKeys.some((k) => k.includes("tags") && k.includes("orderIndex")));
});

test("Submission model enforces statuses, strips hidden testcase data, and defines ownership indexes", async () => {
  assert.equal(SUBMISSION_STATUSES.length, 10);
  assert.ok(SUBMISSION_STATUSES.includes("Execution Service Error"));
  assert.ok(SUBMISSION_STATUSES.includes("Output Limit Exceeded"));

  const sub = new Submission({
    user: new mongoose.Types.ObjectId(),
    problem: new mongoose.Types.ObjectId(),
    problemSlug: "two-sum",
    problemVersion: 1,
    language: "cpp",
    code: "class Solution {};",
    status: "Wrong Answer",
    score: 50,
    passedCount: 1,
    totalCount: 2,
    testResults: [
      {
        testCaseIndex: 0,
        verdict: "Accepted",
        passed: true,
        isHidden: false,
        input: "public-in",
        actualOutput: "public-out",
        expectedOutput: "public-out",
      },
      {
        testCaseIndex: 1,
        verdict: "Wrong Answer",
        passed: false,
        isHidden: true,
        input: "SECRET_HIDDEN_INPUT",
        actualOutput: "SECRET_ACTUAL",
        expectedOutput: "SECRET_EXPECTED",
        error: "SECRET_DIAGNOSTIC",
      },
    ],
  });

  await sub.validate();

  assert.equal(sub.testResults[0].input, "public-in");
  assert.equal(sub.testResults[1].isHidden, true);
  assert.equal(sub.testResults[1].input, undefined);
  assert.equal(sub.testResults[1].actualOutput, undefined);
  assert.equal(sub.testResults[1].expectedOutput, undefined);
  assert.equal(sub.testResults[1].error, undefined);

  const indexList = Submission.schema.indexes();
  assert.ok(
    indexList.some(
      ([fields]) => "user" in fields && "problemSlug" in fields && "createdAt" in fields
    )
  );
  assert.ok(
    indexList.some(
      ([fields, opts]) =>
        "user" in fields && "idempotencyKey" in fields && opts?.unique === true
    )
  );
});

test("UserProgress model supports per-language saved code and unique compound indexes", () => {
  const progress = new UserProgress({
    user: new mongoose.Types.ObjectId(),
    problem: new mongoose.Types.ObjectId(),
    problemSlug: "two-sum",
    bestStatus: "Accepted",
    submissionCount: 3,
    savedCode: {
      javascript: { code: "function twoSum() {}", updatedAt: new Date() },
      cpp: { code: "vector<int> twoSum() {}", updatedAt: new Date() },
    },
  });

  assert.equal(progress.validateSync(), undefined);
  assert.equal(progress.savedCode.javascript.code, "function twoSum() {}");
  assert.equal(progress.savedCode.cpp.code, "vector<int> twoSum() {}");
  assert.equal(progress.savedCode.python.code, "");
  assert.equal(progress.savedCode.java.code, "");
  assert.equal(typeof UserProgress.recordSubmissionAttempt, "function");

  const indexList = UserProgress.schema.indexes();
  assert.ok(
    indexList.some(([fields, opts]) => "user" in fields && "problem" in fields && opts?.unique)
  );
  assert.ok(
    indexList.some(([fields, opts]) => "user" in fields && "problemSlug" in fields && opts?.unique)
  );
});
