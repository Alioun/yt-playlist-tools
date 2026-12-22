import { isJobDataFor, type Job } from "../../shared/contracts/jobs"

export function confirmsGatherJob(job: Job, data: unknown): boolean {
  switch (job.kind) {
    case "queueAddList":
      return isJobDataFor(job, data) && data.confirmed
    case "addBatch":
      return isJobDataFor(job, data) && data.results.some(row => row.setVideoId !== undefined)
    case "removeBatch":
      return isJobDataFor(job, data) && data.removed === job.setVideoIds.length
    default:
      return true
  }
}
