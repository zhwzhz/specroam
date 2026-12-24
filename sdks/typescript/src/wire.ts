import * as grpc from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import { join } from 'node:path';

const defs = loadSync(join(__dirname, 'runner.proto'), {
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true,
});
const root = grpc.loadPackageDefinition(defs);
const v1 = (root.specroam as grpc.GrpcObject).v1 as grpc.GrpcObject;
export const Remote = v1.Runner as grpc.ServiceClientConstructor;
export interface Run {
  runId: string;
  planDigest: string;
  state: string;
  verdict: string;
  code: string;
  lastSeq: string;
}
export interface Event {
  runId: string;
  seq: string;
  kind: string;
  code: string;
  actorId: string;
  stepId: string;
  attempt: number;
  unixMs: string;
  redactedPayloadJson: Buffer;
  evidenceRefs: string[];
  operationId: string;
  leaseEpoch: string;
}
export interface Validation {
  planDigest: string;
  normalizedIrJson: Buffer;
  errors: { code: string; path: string; message: string }[];
}
export interface Manifest {
  planVersions: string[];
  runnerVersion: string;
  registryVersion: string;
  capabilities: string[];
}
