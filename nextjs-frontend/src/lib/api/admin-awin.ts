import 'server-only';

import {
  adminAwinEnqueueRun,
  adminAwinGetRun,
  adminAwinListRuns,
  type AdminAwinEnqueueRunData,
} from './generated';
import { callBackend } from './server';

const withSession = { withSession: true } as const;

export function enqueueAdminAwinRun(body: AdminAwinEnqueueRunData['body']) {
  return callBackend(
    (client) => adminAwinEnqueueRun({ client, body, signal: AbortSignal.timeout(5_000) }),
    withSession
  );
}

export function fetchAdminAwinRuns(query: { limit: number; offset: number }) {
  return callBackend(
    (client) => adminAwinListRuns({ client, query, signal: AbortSignal.timeout(5_000) }),
    withSession
  );
}

export function fetchAdminAwinRun(id: string) {
  return callBackend(
    (client) =>
      adminAwinGetRun({
        client,
        path: { run_id: id },
        signal: AbortSignal.timeout(5_000),
      }),
    withSession
  );
}
