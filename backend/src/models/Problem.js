import mongoose from "mongoose";

const languageCodeMapSchema = new mongoose.Schema(
  {
    javascript: { type: String, default: "" },
    python: { type: String, default: "" },
    java: { type: String, default: "" },
    cpp: { type: String, default: "" },
  },
  { _id: false }
);

const exampleSchema = new mongoose.Schema(
  {
    input: { type: String, required: true },
    output: { type: String, required: true },
    explanation: { type: String, default: "" },
  },
  { _id: false }
);

const testCaseSchema = new mongoose.Schema(
  {
    input: { type: String, default: "" },
    expectedOutput: { type: String, required: true },
    isHidden: { type: Boolean, default: false },
    weight: {
      type: Number,
      default: 1,
      min: [0.01, "Test case weight must be greater than 0"],
    },
    explanation: { type: String, default: "" },
  },
  { _id: false }
);

const editorialSchema = new mongoose.Schema(
  {
    summary: { type: String, default: "" },
    approach: { type: String, default: "" },
    timeComplexity: { type: String, default: "" },
    spaceComplexity: { type: String, default: "" },
    code: { type: languageCodeMapSchema, default: () => ({}) },
  },
  { _id: false }
);

const runnerConfigSchema = new mongoose.Schema(
  {
    mode: {
      type: String,
      enum: ["return_value", "in_place", "stdout", "custom"],
      default: "return_value",
    },
    functionName: { type: languageCodeMapSchema, default: () => ({}) },
    // Hidden by default so test harness templates are not leaked in public API responses
    codeTemplate: { type: languageCodeMapSchema, select: false, default: () => ({}) },
    checker: {
      type: String,
      enum: ["trim", "exact", "tokens", "float", "unordered_array", "custom"],
      default: "trim",
    },
    tolerance: {
      type: Number,
      default: 1e-6,
      min: 0,
      max: 1,
    },
    scoring: {
      type: String,
      enum: ["all_or_nothing", "percent", "weighted"],
      default: "all_or_nothing",
    },
    timeLimitSeconds: {
      type: Number,
      default: 2,
      min: 0.1,
      max: 30,
    },
    memoryLimitMb: {
      type: Number,
      default: 512,
      min: 16,
      max: 2048,
    },
    dataStructureTypes: {
      type: [String],
      default: [],
    },
  },
  { _id: false }
);

export const PUBLIC_PROBLEM_PROJECTION = {
  slug: 1,
  title: 1,
  orderIndex: 1,
  difficulty: 1,
  category: 1,
  tags: 1,
  description: 1,
  examples: 1,
  constraints: 1,
  starterCode: 1,
  hints: 1,
  isPublished: 1,
  version: 1,
  stats: 1,
  "runnerConfig.mode": 1,
  "runnerConfig.functionName": 1,
  "runnerConfig.checker": 1,
  "runnerConfig.scoring": 1,
  "runnerConfig.timeLimitSeconds": 1,
  "runnerConfig.memoryLimitMb": 1,
  "runnerConfig.dataStructureTypes": 1,
  createdAt: 1,
  updatedAt: 1,
};

const problemSchema = new mongoose.Schema(
  {
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Slug must be lowercase kebab-case"],
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    orderIndex: {
      type: Number,
      default: 0,
      index: true,
    },
    difficulty: {
      type: String,
      enum: ["Easy", "Medium", "Hard"],
      required: true,
      index: true,
    },
    category: {
      type: String,
      default: "",
      trim: true,
    },
    tags: {
      type: [String],
      default: [],
      index: true,
    },
    description: {
      text: { type: String, required: true },
      notes: { type: [String], default: [] },
    },
    examples: {
      type: [exampleSchema],
      default: [],
    },
    constraints: {
      type: [String],
      default: [],
    },
    starterCode: {
      type: languageCodeMapSchema,
      default: () => ({}),
    },
    runnerConfig: {
      type: runnerConfigSchema,
      default: () => ({}),
    },
    // Protected by default projection; explicitly select "+testCases" only in judging engine
    testCases: {
      type: [testCaseSchema],
      select: false,
      default: [],
    },
    hints: {
      type: [String],
      default: [],
    },
    editorial: {
      type: editorialSchema,
      select: false,
      default: () => ({}),
    },
    referenceSolutions: {
      type: languageCodeMapSchema,
      select: false,
      default: () => ({}),
    },
    isPublished: {
      type: Boolean,
      default: false,
      index: true,
    },
    version: {
      type: Number,
      default: 1,
      min: 1,
    },
    stats: {
      totalSubmissions: { type: Number, default: 0, min: 0 },
      acceptedSubmissions: { type: Number, default: 0, min: 0 },
    },
  },
  { timestamps: true }
);

// Indexes for scalable listing, filtering, search, and pagination (~300+ problems)
problemSchema.index({ isPublished: 1, orderIndex: 1 });
problemSchema.index({ isPublished: 1, difficulty: 1, orderIndex: 1 });
problemSchema.index({ isPublished: 1, tags: 1, orderIndex: 1 });
problemSchema.index({
  title: "text",
  category: "text",
  tags: "text",
  "description.text": "text",
});

/**
 * Explicit allowlist serializer so hidden testcases, runner templates, and
 * reference solutions are never accidentally leaked to frontend clients.
 */
problemSchema.methods.toPublicJSON = function toPublicJSON({ includePublicTests = false } = {}) {
  const publicTests =
    includePublicTests && Array.isArray(this.testCases)
      ? this.testCases
          .filter((tc) => !tc.isHidden)
          .map((tc, index) => ({
            index,
            input: tc.input,
            expectedOutput: tc.expectedOutput,
            explanation: tc.explanation || "",
          }))
      : undefined;

  return {
    id: this._id,
    slug: this.slug,
    title: this.title,
    orderIndex: this.orderIndex,
    difficulty: this.difficulty,
    category: this.category,
    tags: this.tags,
    description: this.description,
    examples: this.examples,
    constraints: this.constraints,
    starterCode: this.starterCode,
    hints: this.hints,
    version: this.version,
    stats: this.stats,
    runnerMeta: {
      mode: this.runnerConfig?.mode || "return_value",
      checker: this.runnerConfig?.checker || "trim",
      scoring: this.runnerConfig?.scoring || "all_or_nothing",
      timeLimitSeconds: this.runnerConfig?.timeLimitSeconds ?? 2,
      memoryLimitMb: this.runnerConfig?.memoryLimitMb ?? 512,
    },
    ...(publicTests ? { publicTestCases: publicTests } : {}),
  };
};

const Problem = mongoose.model("Problem", problemSchema);

export default Problem;
