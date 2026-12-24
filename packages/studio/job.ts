import { runAgent } from './agent';
import { manual } from './manual';
import { runFlowJob } from './flows';
import { workflow } from './workflow';
const job = JSON.parse(process.env.SPECROAM_STUDIO_JOB ?? '{}');
const progress = (event: unknown) => console.log('EVENT ' + JSON.stringify(event));
(job.action === 'agent'
  ? runAgent(job, progress)
  : job.action === 'manual'
    ? manual(job)
    : job.action === 'flow'
      ? runFlowJob(job, progress)
      : workflow(job, progress)
)
  .then((rows) => console.log('RESULT ' + JSON.stringify(rows)))
  .catch((e) => {
    console.error('FAILED ' + (e.code && typeof e.code === 'string' ? e.code : e.message).slice(0, 180));
    process.exitCode = 1;
  });
