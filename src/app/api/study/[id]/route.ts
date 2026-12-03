import { NextResponse } from "next/server";
import { deleteStudy, loadStudy, saveStudy } from "@/lib/db";
import { fail, failure } from "@/lib/http";
import { closeLostCalls } from "@/lib/calls";
import { isRunning, liveSteps, resume } from "@/lib/pipeline";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  try {
    const { id } = await params;
    const study = await loadStudy(id);
    if (!study) return fail("Study not found", 404);
    // A study marked running that no worker owns was cut off, usually by a server restart.
    if (study.status === "running" && !isRunning(id)) {
      study.status = "error";
      study.error = "This study was interrupted. Resume to continue from the last finished step.";
      for (const step of study.steps) {
        if (step.state === "running") {
          step.state = "pending";
          step.endedAt ??= study.updatedAt; // the last moment it is known to have been alive
        }
        closeLostCalls(step, "Cut off when the study was interrupted.");
      }
      await saveStudy(study);
    }
    // Disk holds the last checkpoint. While the study runs, the steps in memory know each call's status now.
    const steps = liveSteps(id);
    if (steps) study.steps = steps;
    // `now` lets the page count time since each call by the server's clock, not the viewer's.
    return NextResponse.json({ study, now: new Date().toISOString() });
  } catch (err) {
    return failure(err);
  }
}

export async function POST(_request: Request, { params }: Context) {
  try {
    const { id } = await params;
    const study = await resume(id);
    return study ? NextResponse.json({ ok: true }) : fail("Study not found", 404);
  } catch (err) {
    return failure(err);
  }
}

export async function DELETE(_request: Request, { params }: Context) {
  try {
    const { id } = await params;
    if (isRunning(id)) return fail("This study is still running", 409);
    await deleteStudy(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return failure(err);
  }
}
