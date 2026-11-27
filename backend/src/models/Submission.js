import mongoose from "mongoose";

export const SUBMISSION_STATUSES = Object.freeze([
  "Pending",
  "Processing",
  "Accepted",
  "Wrong Answer",
  "Compilation Error",
  "Runtime Error",
  "Time Limit Exceeded",
  "Memory Limit Exceeded",
  "Output Limit Exceeded",
  "Execution Service Error",
]);

const testResultSchema = new mongoose.Schema(
  {
    testCaseIndex: { type: Number, required: true, min: 0 },
    verdict: { type: String, required: true },
    passed: { type: Boolean, required: true },
    isHidden: { type: Boolean, default: false },
    input: { type: String },
    actualOutput: { type: String },
    expectedOutput: { type: String },
    error: { type: String },
    timeMs: { type: Number, default: null },
    memoryKb: { type: Number, default: null },
  },
  { _id: false }
);

const submissionSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    problem: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Problem",
      required: true,
      index: true,
    },
    problemSlug: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    problemVersion: {
      type: Number,
      required: true,
      default: 1,
      min: 1,
    },
    language: {
      type: String,
      enum: ["javascript", "python", "java", "cpp"],
      required: true,
    },
    code: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: SUBMISSION_STATUSES,
      default: "Pending",
      required: true,
      index: true,
    },
    score: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    passedCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    totalCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    compileDiagnostics: {
      type: String,
      default: "",
      maxlength: 16384,
    },
    runtimeMs: {
      type: Number,
      default: null,
      min: 0,
    },
    memoryKb: {
      type: Number,
      default: null,
      min: 0,
    },
    testResults: {
      type: [testResultSchema],
      default: [],
    },
    sessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Session",
      default: null,
    },
    idempotencyKey: {
      type: String,
      default: null,
      trim: true,
    },
  },
  { timestamps: true }
);

// Strip hidden testcase inputs, expected outputs, and raw diagnostics before saving
submissionSchema.pre("validate", function sanitizeHiddenTestResults() {
  if (!Array.isArray(this.testResults)) return;

  this.testResults = this.testResults.map((entry) => {
    if (!entry || !entry.isHidden) return entry;
    return {
      testCaseIndex: entry.testCaseIndex,
      verdict: entry.verdict,
      passed: entry.passed,
      isHidden: true,
      timeMs: entry.timeMs ?? null,
      memoryKb: entry.memoryKb ?? null,
    };
  });
});

// Indexes for ownership verification, submission history, and idempotency
submissionSchema.index({ user: 1, problemSlug: 1, createdAt: -1 });
submissionSchema.index({ user: 1, createdAt: -1 });
submissionSchema.index({ user: 1, status: 1, createdAt: -1 });
submissionSchema.index({ problem: 1, createdAt: -1 });
submissionSchema.index(
  { user: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string" } },
  }
);

const Submission = mongoose.model("Submission", submissionSchema);

export default Submission;
