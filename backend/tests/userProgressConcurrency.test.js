import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import UserProgress from "../src/models/UserProgress.js";

const port = process.env.PHASE1_TEST_MONGO_PORT;

test("concurrent UserProgress upserts preserve Accepted and count every distinct attempt", {
  skip: port ? false : "Requires a disposable MongoDB listener on PHASE1_TEST_MONGO_PORT",
}, async (t) => {
  assert.match(port, /^\d{1,5}$/);
  await mongoose.connect(`mongodb://127.0.0.1:${port}/phase1_${randomUUID().replaceAll("-", "")}`, {
    serverSelectionTimeoutMS: 5000,
  });
  t.after(async () => {
    try {
      await mongoose.connection.dropDatabase();
    } finally {
      await mongoose.disconnect();
    }
  });
  await UserProgress.init();

  const userId = new mongoose.Types.ObjectId().toHexString();
  const baseTime = new Date("2026-01-01T00:00:00.000Z").getTime();
  for (let round = 0; round < 8; round += 1) {
    const problemId = new mongoose.Types.ObjectId().toHexString();
    const problemSlug = ` Problem-${round} `;
    const record = (i, isAccepted) => UserProgress.recordSubmissionAttempt({
      userId, problemId, problemSlug, isAccepted, now: new Date(baseTime + i),
    });
    await Promise.all(Array.from({ length: 20 }, (_, i) => record(i, i === round)));
    await record(10, false);

    const rows = await UserProgress.find({ user: userId, problem: problemId }).lean();
    assert.equal(rows.length, 1);
    const [progress] = rows;
    assert.ok(progress.user instanceof mongoose.Types.ObjectId);
    assert.ok(progress.problem instanceof mongoose.Types.ObjectId);
    assert.equal(progress.problemSlug, `problem-${round}`);
    assert.equal(progress.bestStatus, "Accepted");
    assert.equal(progress.firstAcceptedAt.getTime(), baseTime + round);
    assert.equal(progress.lastSubmittedAt.getTime(), baseTime + 19);
    assert.equal(progress.submissionCount, 21);
  }
});
