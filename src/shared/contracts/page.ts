import type { Job, JobDataById, JobFailureFor } from "./jobs"
import { isJob, isJobDataFor, isJobFailureFor } from "./jobs"
import type { RouteId } from "./identifiers"
import { isRouteId } from "./identifiers"
import { objectShape } from "./object-shape"

export type PageAccountData = { signedIn: true; datasyncId: string } | { signedIn: false; datasyncId: null }
type PageJobDataById = Omit<JobDataById, "account"> & { account: PageAccountData }
export type PageJobData<J extends Job> = PageJobDataById[J["kind"]]
export type PageJobResult<J extends Job = Job> = { ok: true; data: PageJobData<J>; route: RouteId } | JobFailureFor<J>

export function isPageJobDataFor<J extends Job>(job: J, value: unknown): value is PageJobData<J> {
  try {
    if (!isJob(job)) return false
    if (job.kind !== "account") return isJobDataFor(job, value)
    return objectShape(value, { signedIn: v => v === true, datasyncId: v => typeof v === "string" && v.length > 0 }) || objectShape(value, { signedIn: v => v === false, datasyncId: v => v === null })
  } catch {
    return false
  }
}
export function isPageJobResultFor<J extends Job>(job: J, value: unknown): value is PageJobResult<J> {
  try {
    return isJob(job) && (isJobFailureFor(job, value) || objectShape(value, { ok: v => v === true, route: isRouteId, data: v => isPageJobDataFor(job, v) }))
  } catch {
    return false
  }
}
